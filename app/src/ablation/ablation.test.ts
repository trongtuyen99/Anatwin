import * as THREE from "three";
import { describe, expect, it } from "vitest";
import type { Manifest, MeshData, VesselGraph, Volume } from "../pkg/types";
import { AblationModel, levelOf, type Needle } from "./ablation";

// Synthetic 60 mm cube, 1 mm voxels, voxel (i, j, k) at world (i, j, k).
const N = 60;
const AFFINE = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
const TUMOR = new THREE.Vector3(30, 30, 15);
const VESSEL_X = 37; // portal vein: a line along y at x = 37, z = 15, radius 1 mm

function volume(f: (x: number, y: number, z: number) => number): Volume {
  const data = new Uint8Array(N * N * N);
  for (let z = 0; z < N; z++) for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) data[x + N * (y + N * z)] = f(x, y, z);
  return { dims: [N, N, N], affine: AFFINE, data };
}

const anatomy = volume((x, y, z) => {
  if (Math.hypot(x - TUMOR.x, y - TUMOR.y, z - TUMOR.z) <= 3) return 10;
  if (Math.hypot(x - VESSEL_X, z - 15) <= 1 && y >= 10 && y <= 50) return 2;
  if (z >= 35 && z <= 37 && x <= 32) return 60; // a "rib" over the left part
  if (x >= 10 && x <= 50 && y >= 10 && y <= 50 && z <= 30) return 1;
  return 0;
});
const dist10 = (d: number) => Math.min(255, Math.round(Math.max(0, d) * 10));
const portalMap = volume((x, _y, z) => dist10(Math.hypot(x - VESSEL_X, z - 15) - 1));
const tumorMap = volume((x, y, z) => dist10(Math.hypot(x - TUMOR.x, y - TUMOR.y, z - TUMOR.z) - 3));

const manifest = {
  caseId: "test", procedure: "liver_resection", title: { vi: "", en: "" }, reference: "", volumes: [],
  targetOrgan: "liver",
  labels: { anatomy: { file: "a", values: { "1": "liver", "2": "portal_vein", "10": "tumor_01", "60": "rib_l_01" } } },
  structures: [
    { id: "liver", group: "organ", role: "target", name: { vi: "", en: "Liver" }, mesh: "", label: { file: "a", value: 1 } },
    { id: "tumor_01", group: "tumor", role: "lesion", name: { vi: "", en: "Lesion 1" }, mesh: "", label: { file: "a", value: 10 } },
    { id: "portal_vein", group: "vein", role: "risk", name: { vi: "", en: "Portal vein" }, mesh: "", graph: "g", distanceMap: "d" },
    { id: "rib_l_01", group: "bone", role: "landmark", name: { vi: "", en: "Left rib 1" }, mesh: "" },
  ],
  thresholds: { minRemnantPercent: 30, resectionMargin_mm: 10, ablationMargin_mm: 5, heatSinkVesselRadius_mm: 1.5 },
} as unknown as Manifest;

const line = (pts: [number, number, number][]): MeshData => ({ positions: new Float32Array(pts.flat()), indices: new Uint32Array() });
const meshes = new Map<string, MeshData>([
  ["portal_vein", line(Array.from({ length: 21 }, (_, i) => [VESSEL_X, 10 + 2 * i, 15] as [number, number, number]))],
  ["rib_l_01", line([[0, 30, 36], [16, 30, 36], [32, 30, 36]])],
]);

function graph(r: number): VesselGraph {
  const nodes = Array.from({ length: 21 }, (_, i) => ({ id: i, p: [VESSEL_X, 10 + 2 * i, 15] as [number, number, number], r }));
  return { vessel: "portal_vein", flow: "towards_leaves", nodes, branches: [{ id: 1, parent: null, nodes: nodes.map((n) => n.id) }] };
}

function model(r = 1) {
  return new AblationModel(manifest, anatomy, new Map([["portal_vein", portalMap]]), tumorMap, meshes, new Map([["portal_vein", graph(r)]]));
}

const needle = (entry: [number, number, number], zone: [number, number, number] = [40, 30, 30]): Needle => ({
  entry: new THREE.Vector3(...entry), tip: TUMOR.clone(), zone,
});

describe("AblationModel", () => {
  it("levels follow the safety table", () => {
    expect([levelOf(1.9), levelOf(2), levelOf(4.9), levelOf(5)]).toEqual(["crimson", "amber", "amber", "cyan"]);
  });

  it("flags a path through a rib as blocked and crimson", () => {
    const r = model().evaluate(needle([30, 30, 59]));
    expect(r.blocked.map((s) => s.id)).toEqual(["rib_l_01"]);
    expect(r.level).toBe("crimson");
    expect(r.length_mm).toBeCloseTo(44, 5);
  });

  it("passes beside the rib and measures the vessel distance", () => {
    const r = model().evaluate(needle([48, 30, 59]));
    expect(r.blocked).toHaveLength(0);
    const portal = r.risks.find((x) => x.id === "portal_vein")!;
    // the tip region is ~7 mm from the axis -> ~6 mm from the wall
    expect(portal.distance_mm).toBeGreaterThan(3);
    expect(portal.distance_mm).toBeLessThan(8);
    expect(portal.capped).toBe(false);
  });

  it("measures coverage of tumor and tumor + margin", () => {
    const m = model();
    const big = m.evaluate(needle([48, 30, 59], [40, 30, 30]));
    expect(big.hasMargin).toBe(true);
    expect(big.targetCoverage).toBe(1);
    expect(big.tumorCoverage).toBe(1);
    const small = m.evaluate(needle([48, 30, 59], [10, 10, 10]));
    expect(small.tumorCoverage).toBe(1); // tumor r = 3 inside the 5 mm sphere
    expect(small.targetCoverage).toBeLessThan(0.5); // tumor + 5 mm (r = 8) is not
  });

  it("reports heat sink only for vessels above the radius threshold", () => {
    expect(model(1).evaluate(needle([48, 30, 59])).heatSink).toHaveLength(0);
    const rows = model(2).evaluate(needle([48, 30, 59])).heatSink;
    expect(rows).toHaveLength(1);
    expect(rows[0].inside).toBe(true);
  });

  it("finds clear skin windows and suggests an entry", () => {
    const m = model();
    const pos = new Float32Array([30, 30, 59, 48, 30, 59]);
    const clear = m.clearWindows(pos, null, TUMOR);
    expect([...clear]).toEqual([0, 1]);
    expect(m.suggestEntry(pos, clear, TUMOR)?.toArray()).toEqual([48, 30, 59]);
  });
});
