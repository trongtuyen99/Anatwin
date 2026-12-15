import * as THREE from "three";
import type { Manifest, MeshData, Structure, VesselGraph, Volume } from "../pkg/types";

/** Distance levels: safe >= 5 mm, close 2 to < 5 mm, danger < 2 mm or crossing. */
export type Level = "cyan" | "amber" | "crimson";
export const levelOf = (d: number): Level => (d < 2 ? "crimson" : d < 5 ? "amber" : "cyan");

/** A vessel this close to the zone (or inside it) can carry heat away. */
export const HEAT_SINK_NEAR_MM = 5;
const STEP_MM = 0.5;
const DIST_CAP = 255; // uint8 distance maps: 0.1 mm steps, 255 means >= 25.5 mm

export interface Needle {
  entry: THREE.Vector3;
  tip: THREE.Vector3;
  /** ablation zone size (mm): length along the needle, then the two widths */
  zone: [number, number, number];
}

export type Sampler = (x: number, y: number, z: number) => number;

/** Nearest-voxel lookup at a world (RAS mm) position, without allocations. */
export function sampler(vol: Volume, outside = -1): Sampler {
  const e = new THREE.Matrix4().fromArray(vol.affine).transpose().invert().elements;
  const [nx, ny, nz] = vol.dims;
  const d = vol.data;
  return (x, y, z) => {
    const i = Math.round(e[0] * x + e[4] * y + e[8] * z + e[12]);
    const j = Math.round(e[1] * x + e[5] * y + e[9] * z + e[13]);
    const k = Math.round(e[2] * x + e[6] * y + e[10] * z + e[14]);
    if (i < 0 || j < 0 || k < 0 || i >= nx || j >= ny || k >= nz) return outside;
    return d[i + nx * (j + ny * k)];
  };
}

/**
 * Zone frame: rotation whose X axis is the needle direction, origin at the tip,
 * plus the semi-axes. The zone is an ellipsoid centred on the tip.
 */
export function zoneFrame(n: Needle) {
  const u = n.tip.clone().sub(n.entry);
  if (u.lengthSq() < 1e-6) u.set(0, 0, 1);
  u.normalize();
  const ref = Math.abs(u.z) < 0.9 ? new THREE.Vector3(0, 0, 1) : new THREE.Vector3(1, 0, 0);
  const v = new THREE.Vector3().crossVectors(ref, u).normalize();
  const w = new THREE.Vector3().crossVectors(u, v);
  const semi = n.zone.map((x) => Math.max(0.5, x / 2)) as [number, number, number];
  const local2world = new THREE.Matrix4().makeBasis(u, v, w).setPosition(n.tip);
  return { u, v, w, semi, world2local: local2world.clone().invert(), local2world };
}

/** Unit sphere -> zone ellipsoid (scale < 1 for the grow animation). */
export function zoneMatrix(n: Needle, scale = 1): THREE.Matrix4 {
  const f = zoneFrame(n);
  return f.local2world.clone().multiply(new THREE.Matrix4().makeScale(f.semi[0] * scale, f.semi[1] * scale, f.semi[2] * scale));
}

function segDist2(px: number, py: number, pz: number, a: THREE.Vector3, d: THREE.Vector3, len2: number) {
  let t = len2 > 0 ? ((px - a.x) * d.x + (py - a.y) * d.y + (pz - a.z) * d.z) / len2 : 0;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  const x = a.x + d.x * t - px, y = a.y + d.y * t - py, z = a.z + d.z * t - pz;
  return x * x + y * y + z * z;
}

export interface RiskRow { id: string; name: string; distance_mm: number; capped: boolean; level: Level }
export interface NearRow { id: string; name: string; distance_mm: number; crossed: boolean; level: Level }
export interface HeatRow { id: string; name: string; radius_mm: number | null; inside: boolean; point: THREE.Vector3 }

export interface NeedleReport {
  length_mm: number;
  /** labelled structures the path goes through (target organ and tumors excluded) */
  crossed: Structure[];
  /** the subset the needle must not cross: bones, other organs, large vessels */
  blocked: Structure[];
  risks: RiskRow[];
  nearest: NearRow[];
  level: Level;
  /** fraction (0..1) of tumor + ablation margin inside the zone */
  targetCoverage: number;
  tumorCoverage: number;
  hasMargin: boolean;
  heatSink: HeatRow[];
  ms: number;
}

/** Structures the needle must not cross, and that block an entry window. */
export function isBlocking(s: Structure): boolean {
  return s.group === "bone" || s.group === "context_organ" || s.group === "artery" || (s.group === "vein" && !s.graph);
}

const ignored = (s: Structure) => s.role === "target" || s.group === "tumor" || s.group === "liver_segment" || s.group === "skin";

/**
 * Needle planning (F4). Path checks use the anatomy label map and the
 * distance maps; nearest distances use mesh vertices; coverage uses the
 * tumor distance map (tumor + ablation margin as voxels).
 */
export class AblationModel {
  private anat: Sampler | null;
  private labelOf = new Map<number, Structure>();
  private blockLut = new Uint8Array(256);
  private ignoreLut = new Uint8Array(256);
  private dmaps: { s: Structure; f: Sampler }[] = [];
  private verts: { s: Structure; p: Float32Array }[] = [];
  private bigVessels: { s: Structure; p: Float32Array }[] = [];
  private trees: { s: Structure; g: VesselGraph; branchOf: Map<number, VesselGraph["branches"][number]> }[] = [];
  private target = new Float32Array(0);
  private tumorFlag = new Uint8Array(0);
  private nTumor = 0;
  readonly hasMargin: boolean;

  constructor(
    private manifest: Manifest,
    anatomy: Volume | undefined,
    distanceMaps: Map<string, Volume>,
    tumorMap: Volume | undefined,
    meshes: Map<string, MeshData>,
    graphs: Map<string, VesselGraph>,
  ) {
    const byId = new Map(manifest.structures.map((s) => [s.id, s]));
    for (const [v, id] of Object.entries(manifest.labels?.anatomy?.values ?? {})) {
      const s = byId.get(id);
      if (!s) continue;
      const k = Number(v);
      this.labelOf.set(k, s);
      if (k < 256) {
        this.blockLut[k] = isBlocking(s) ? 1 : 0;
        this.ignoreLut[k] = ignored(s) ? 1 : 0;
      }
    }
    this.anat = anatomy ? sampler(anatomy) : null;
    for (const s of manifest.structures) {
      const dm = distanceMaps.get(s.id);
      if (dm) this.dmaps.push({ s, f: sampler(dm) });
      const md = meshes.get(s.id);
      if (md && !ignored(s)) this.verts.push({ s, p: md.positions });
      if (md && (s.group === "vein" || s.group === "artery") && !s.graph) this.bigVessels.push({ s, p: md.positions });
      const g = graphs.get(s.id);
      if (g) {
        const branchOf = new Map<number, VesselGraph["branches"][number]>();
        for (const b of g.branches) for (const n of b.nodes) if (!branchOf.has(n)) branchOf.set(n, b);
        this.trees.push({ s, g, branchOf });
      }
    }
    this.hasMargin = this.buildTarget(tumorMap, anatomy);
  }

  /** Voxels of tumor + ablation margin (world coordinates) and which of them are tumor. */
  private buildTarget(tumorMap: Volume | undefined, anatomy: Volume | undefined): boolean {
    const margin10 = Math.round(this.manifest.thresholds.ablationMargin_mm * 10);
    const tumorVals = new Set(this.manifest.structures.filter((s) => s.group === "tumor" && s.label).map((s) => s.label!.value));
    const vol = tumorMap ?? anatomy;
    if (!vol) return false;
    const useMap = !!tumorMap && margin10 < DIST_CAP;
    const [nx, ny, nz] = vol.dims;
    const a = vol.affine, d = vol.data;
    const pts: number[] = [];
    const flag: number[] = [];
    for (let k = 0; k < nz; k++)
      for (let j = 0; j < ny; j++)
        for (let i = 0; i < nx; i++) {
          const v = d[i + nx * (j + ny * k)];
          const inTarget = useMap ? v <= margin10 : tumorVals.has(v);
          if (!inTarget) continue;
          pts.push(a[0] * i + a[1] * j + a[2] * k + a[3], a[4] * i + a[5] * j + a[6] * k + a[7], a[8] * i + a[9] * j + a[10] * k + a[11]);
          flag.push(useMap ? (v === 0 ? 1 : 0) : 1);
        }
    this.target = new Float32Array(pts);
    this.tumorFlag = new Uint8Array(flag);
    this.nTumor = flag.reduce((s, x) => s + x, 0);
    return useMap;
  }

  /** Min distance (mm) from the path entry -> tip to each distance-mapped structure; 25.5 = capped. */
  private pathRisk(a: THREE.Vector3, b: THREE.Vector3, step = STEP_MM): number[] {
    const L = a.distanceTo(b);
    const n = Math.max(1, Math.ceil(L / step));
    const out = this.dmaps.map(() => DIST_CAP);
    for (let s = 0; s <= n; s++) {
      const t = s / n;
      const x = a.x + (b.x - a.x) * t, y = a.y + (b.y - a.y) * t, z = a.z + (b.z - a.z) * t;
      for (let i = 0; i < this.dmaps.length; i++) {
        const v = this.dmaps[i].f(x, y, z);
        if (v >= 0 && v < out[i]) out[i] = v;
      }
    }
    return out;
  }

  evaluate(n: Needle): NeedleReport {
    const t0 = performance.now();
    const { entry: a, tip: b } = n;
    const L = a.distanceTo(b);
    const steps = Math.max(1, Math.ceil(L / STEP_MM));
    const crossedIds = new Set<string>();
    if (this.anat) {
      for (let s = 0; s <= steps; s++) {
        const t = s / steps;
        const lab = this.anat(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t, a.z + (b.z - a.z) * t);
        if (lab > 0 && !this.ignoreLut[lab]) {
          const st = this.labelOf.get(lab);
          if (st) crossedIds.add(st.id);
        }
      }
    }
    const crossed = this.manifest.structures.filter((s) => crossedIds.has(s.id));
    const blocked = crossed.filter(isBlocking);

    const risk = this.pathRisk(a, b);
    const risks: RiskRow[] = this.dmaps.map(({ s }, i) => {
      const d = crossedIds.has(s.id) ? 0 : risk[i] / 10;
      return { id: s.id, name: s.name.en, distance_mm: d, capped: risk[i] >= DIST_CAP, level: levelOf(d) };
    });

    // nearest structures: mesh vertices to the segment, refined by the distance maps
    const dir = b.clone().sub(a);
    const len2 = dir.lengthSq();
    const nearest: NearRow[] = this.verts.map(({ s, p }) => {
      let best = Infinity;
      for (let i = 0; i < p.length; i += 3) {
        const d2 = segDist2(p[i], p[i + 1], p[i + 2], a, dir, len2);
        if (d2 < best) best = d2;
      }
      let d = Math.sqrt(best);
      const r = risks.find((x) => x.id === s.id);
      if (r && !r.capped) d = Math.min(d, r.distance_mm);
      const isCrossed = crossedIds.has(s.id);
      if (isCrossed) d = 0;
      return { id: s.id, name: s.name.en, distance_mm: d, crossed: isCrossed, level: levelOf(d) };
    }).sort((x, y) => x.distance_mm - y.distance_mm).slice(0, 8);

    const minRisk = risks.reduce((m, r) => Math.min(m, r.distance_mm), Infinity);
    const level: Level = blocked.length ? "crimson" : Number.isFinite(minRisk) ? levelOf(minRisk) : "cyan";

    // coverage of tumor + margin
    const fr = zoneFrame(n);
    const w2u = zoneMatrix(n).invert().elements;
    let covered = 0, coveredTumor = 0;
    const tg = this.target;
    for (let i = 0, q = 0; i < tg.length; i += 3, q++) {
      const x = tg[i], y = tg[i + 1], z = tg[i + 2];
      const ux = w2u[0] * x + w2u[4] * y + w2u[8] * z + w2u[12];
      const uy = w2u[1] * x + w2u[5] * y + w2u[9] * z + w2u[13];
      const uz = w2u[2] * x + w2u[6] * y + w2u[10] * z + w2u[14];
      if (ux * ux + uy * uy + uz * uz <= 1) {
        covered++;
        coveredTumor += this.tumorFlag[q];
      }
    }
    const nTarget = tg.length / 3;

    return {
      length_mm: L, crossed, blocked, risks, nearest, level,
      targetCoverage: nTarget ? covered / nTarget : 0,
      tumorCoverage: this.nTumor ? coveredTumor / this.nTumor : 0,
      hasMargin: this.hasMargin,
      heatSink: this.heatSink(fr),
      ms: performance.now() - t0,
    };
  }

  /** Vessels of radius >= threshold inside or within HEAT_SINK_NEAR_MM of the zone. */
  private heatSink(fr: ReturnType<typeof zoneFrame>): HeatRow[] {
    const thr = this.manifest.thresholds.heatSinkVesselRadius_mm;
    const e = fr.world2local.elements;
    const [A, B, C] = fr.semi;
    const rho = (x: number, y: number, z: number, grow: number) => {
      const lx = e[0] * x + e[4] * y + e[8] * z + e[12];
      const ly = e[1] * x + e[5] * y + e[9] * z + e[13];
      const lz = e[2] * x + e[6] * y + e[10] * z + e[14];
      return Math.hypot(lx / (A + grow), ly / (B + grow), lz / (C + grow));
    };
    const rows: HeatRow[] = [];
    for (const { s, g, branchOf } of this.trees) {
      const best = new Map<number, HeatRow>();
      for (const node of g.nodes) {
        if (node.r < thr) continue;
        const [x, y, z] = node.p;
        if (rho(x, y, z, HEAT_SINK_NEAR_MM + node.r) > 1) continue;
        const br = branchOf.get(node.id);
        if (!br) continue;
        const inside = rho(x, y, z, 0) <= 1;
        const prev = best.get(br.id);
        if (!prev || node.r > (prev.radius_mm ?? 0) || (inside && !prev.inside)) {
          best.set(br.id, {
            id: s.id, name: br.name?.en ?? `${s.name.en} branch ${br.id}`, radius_mm: node.r,
            inside: inside || !!prev?.inside, point: new THREE.Vector3(x, y, z),
          });
        }
      }
      rows.push(...best.values());
    }
    for (const { s, p } of this.bigVessels) {
      let near = false, inside = false, bestR = Infinity;
      const pt = new THREE.Vector3();
      for (let i = 0; i < p.length; i += 3) {
        if (rho(p[i], p[i + 1], p[i + 2], HEAT_SINK_NEAR_MM) > 1) continue;
        near = true;
        const r0 = rho(p[i], p[i + 1], p[i + 2], 0);
        if (r0 <= 1) inside = true;
        if (r0 < bestR) {
          bestR = r0;
          pt.set(p[i], p[i + 1], p[i + 2]);
        }
      }
      if (near) rows.push({ id: s.id, name: s.name.en, radius_mm: null, inside, point: pt });
    }
    return rows.sort((x, y) => Number(y.inside) - Number(x.inside) || (y.radius_mm ?? 99) - (x.radius_mm ?? 99));
  }

  /**
   * Skin vertices with a straight path to the target that crosses no bone,
   * other organ or large vessel. Back-facing skin is excluded (supine patient).
   */
  clearWindows(pos: ArrayLike<number>, nrm: ArrayLike<number> | null, target: THREE.Vector3, step = 1.5): Uint8Array {
    const n = pos.length / 3;
    const out = new Uint8Array(n);
    if (!this.anat) return out;
    for (let i = 0; i < n; i++) {
      if (nrm && nrm[3 * i + 1] < -0.5) continue;
      const x0 = pos[3 * i], y0 = pos[3 * i + 1], z0 = pos[3 * i + 2];
      const L = Math.hypot(target.x - x0, target.y - y0, target.z - z0);
      const k = Math.max(1, Math.ceil(L / step));
      let ok = 1;
      for (let s = 1; s <= k; s++) {
        const t = s / k;
        const lab = this.anat(x0 + (target.x - x0) * t, y0 + (target.y - y0) * t, z0 + (target.z - z0) * t);
        if (lab > 0 && lab < 256 && this.blockLut[lab]) { ok = 0; break; }
      }
      out[i] = ok;
    }
    return out;
  }

  /**
   * Entry point among the clear windows: the safest path to the risk vessels
   * (in 0.5 mm buckets, capped at 5 mm), then the shortest.
   */
  suggestEntry(pos: ArrayLike<number>, clear: Uint8Array, target: THREE.Vector3): THREE.Vector3 | null {
    let best: { score: number; len: number; p: THREE.Vector3 } | null = null;
    const p = new THREE.Vector3();
    for (let i = 0; i < clear.length; i++) {
      if (!clear[i]) continue;
      p.set(pos[3 * i], pos[3 * i + 1], pos[3 * i + 2]);
      const risk = this.pathRisk(p, target, 1.0).reduce((m, v) => Math.min(m, v), DIST_CAP) / 10;
      const score = Math.floor(Math.min(risk, 5) * 2);
      const len = p.distanceTo(target);
      if (!best || score > best.score || (score === best.score && len < best.len)) best = { score, len, p: p.clone() };
    }
    return best?.p ?? null;
  }
}
