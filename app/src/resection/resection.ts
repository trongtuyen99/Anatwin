import * as THREE from "three";
import type { I18n, Manifest, VesselGraph, Volume } from "../pkg/types";
import { cloneCut, cutFromPlane, evaluator, packCut, PACKED_LEN, type CutSurface } from "./surface";
import type { InitMsg, Result, SuggestMsg, SuggestResult, UpdateMsg } from "./volume.worker";

export interface CutBranch {
  vessel: string;
  branchId: number;
  name?: I18n;
  radius_mm: number;
}

export interface ResectionState extends Result {
  remnantPercent: number;
  functionalPercent: number;
  /** min distance cut surface -> tumor surface (mm); 0 when the cut goes through a tumor */
  margin_mm: number;
  cutsTumor: boolean;
  tumorsLeftBehind: string[];
  cutBranches: CutBranch[];
  hasTerritories: boolean;
}

interface TreeIndex {
  vessel: string;
  graph: VesselGraph;
  order: number[]; // branch indices, parents first
  parentIdx: (number | null)[];
  flags: Uint8Array; // lost per branch id (uploaded as texture)
  texture: THREE.DataTexture;
}

/** Nearest-voxel lookup into a volume using its affine. */
export class VoxelLookup {
  private inv: THREE.Matrix4;
  constructor(private vol: Volume) {
    this.inv = new THREE.Matrix4().fromArray(vol.affine).transpose().invert();
  }
  at(p: THREE.Vector3): number {
    const q = p.clone().applyMatrix4(this.inv);
    const [nx, ny, nz] = this.vol.dims;
    const i = Math.round(q.x), j = Math.round(q.y), k = Math.round(q.z);
    if (i < 0 || j < 0 || k < 0 || i >= nx || j >= ny || k >= nz) return 0;
    return this.vol.data[i + nx * (j + ny * k)];
  }
}

function indexTree(vessel: string, g: VesselGraph): TreeIndex {
  const byId = new Map(g.branches.map((b, i) => [b.id, i]));
  const parentIdx = g.branches.map((b) => (b.parent == null ? null : (byId.get(b.parent) ?? null)));
  const children: number[][] = g.branches.map(() => []);
  parentIdx.forEach((p, i) => p != null && children[p].push(i));
  const order: number[] = [];
  const stack = parentIdx.flatMap((p, i) => (p == null ? [i] : []));
  while (stack.length) {
    const i = stack.pop()!;
    order.push(i);
    stack.push(...children[i]);
  }
  const flags = new Uint8Array(256);
  const texData = new Uint8Array(256 * 4);
  const texture = new THREE.DataTexture(texData, 256, 1, THREE.RGBAFormat);
  texture.minFilter = texture.magFilter = THREE.NearestFilter;
  texture.needsUpdate = true;
  return { vessel, graph: g, order, parentIdx, flags, texture };
}

/**
 * Virtual resection (F3) for a flat or curved cut surface. Volumes are counted in a worker;
 * cut branches and lost territories are derived from the vessel trees here.
 */
export class ResectionModel {
  private worker: Worker;
  private ready: Promise<void>;
  private seq = 0;
  private busy = false;
  private pending: UpdateMsg | null = null;
  private liver?: VoxelLookup;
  private trees: TreeIndex[] = [];
  private tumors: { id: string; verts: Float32Array; centroid: THREE.Vector3 }[] = [];
  private latest = { cutBranches: [] as CutBranch[], margin: 0, cutsTumor: false, left: [] as string[] };
  onResult: (s: ResectionState) => void = () => {};
  hasTerritories: boolean;

  constructor(
    private manifest: Manifest,
    portal: Volume | undefined,
    hepatic: Volume | undefined,
    anatomy: Volume | undefined,
    graphs: Map<string, VesselGraph>,
    tumorMeshes: { id: string; positions: Float32Array }[],
  ) {
    this.hasTerritories = !!portal;
    for (const [id, g] of graphs) this.trees.push(indexTree(id, g));
    for (const t of tumorMeshes) {
      const c = new THREE.Vector3();
      for (let i = 0; i < t.positions.length; i += 3) c.x += t.positions[i], c.y += t.positions[i + 1], c.z += t.positions[i + 2];
      c.divideScalar(t.positions.length / 3);
      this.tumors.push({ id: t.id, verts: t.positions, centroid: c });
    }
    this.worker = new Worker(new URL("./volume.worker.ts", import.meta.url), { type: "module" });
    if (!portal) {
      this.ready = Promise.resolve();
      return;
    }
    this.liver = new VoxelLookup(portal);
    const tumorValues = manifest.structures.filter((s) => s.group === "tumor" && s.label).map((s) => s.label!.value);
    const init: InitMsg = {
      type: "init", dims: portal.dims, affine: portal.affine,
      portal: portal.data as Uint16Array, hepatic: hepatic?.data as Uint16Array | undefined,
      anatomy: anatomy?.data as Uint8Array | undefined, tumorValues,
    };
    this.ready = new Promise((res) => {
      this.worker.onmessage = (e) => {
        if (e.data.type === "ready") {
          this.worker.onmessage = (ev: MessageEvent<Result | SuggestResult>) => {
            if (ev.data.type === "suggest") this.onSuggest?.(ev.data.counts);
            else this.handle(ev.data);
          };
          res();
        }
      };
    });
    this.worker.postMessage(init);
  }

  textureFor(vessel: string): THREE.DataTexture | undefined {
    return this.trees.find((t) => t.vessel === vessel)?.texture;
  }

  /** Sign of f on the side holding the first tumor. */
  resectSign(c: CutSurface): number {
    const t = this.tumors[0];
    if (!t) return 1;
    return evaluator(c).f(t.centroid.x, t.centroid.y, t.centroid.z) >= 0 ? 1 : -1;
  }

  private onSuggest?: (counts: Uint32Array) => void;

  /** Plane through the tumor's far side, offset by the resection margin; origin under the tumor. */
  private planeFor(n: THREE.Vector3): CutSurface {
    const t = this.tumors[0];
    let minS = Infinity;
    for (let i = 0; i < t.verts.length; i += 3) {
      minS = Math.min(minS, n.x * t.verts[i] + n.y * t.verts[i + 1] + n.z * t.verts[i + 2]);
    }
    return cutFromPlane(n, minS - this.manifest.thresholds.resectionMargin_mm - 2, t.centroid);
  }

  /**
   * Bowl around the tumor: edges and corners raised by `rise` toward the
   * removed side, then the whole surface shifted so the tumor keeps the margin.
   */
  private bowlFor(base: CutSurface, rise: number, S: number): CutSurface {
    const c = cloneCut(base);
    c.S = S;
    c.h = [rise, rise, rise, rise, 0, rise, rise, rise, rise];
    const target = this.manifest.thresholds.resectionMargin_mm + 2;
    const t = this.tumors[0];
    for (let it = 0; it < 3; it++) {
      const e = evaluator(c);
      let m = Infinity;
      for (let i = 0; i < t.verts.length; i += 3) m = Math.min(m, e.dist(t.verts[i], t.verts[i + 1], t.verts[i + 2]));
      const shift = m - target;
      if (Math.abs(shift) < 0.2) break;
      c.h = c.h.map((x) => x + shift);
    }
    return c;
  }

  /** Count non-functional liver (removed + lost) for each candidate in the worker. */
  private async score(cands: CutSurface[]): Promise<Uint32Array> {
    const K = cands.length;
    const cuts = new Float32Array(PACKED_LEN * K);
    const lostP = new Uint8Array(256 * K);
    const lostH = new Uint8Array(256 * K);
    cands.forEach((c, i) => {
      packCut(c, cuts, PACKED_LEN * i);
      const { flags } = this.lostFlags(c, 1);
      lostP.set(this.flagsByFlow(flags, "towards_leaves"), 256 * i);
      lostH.set(this.flagsByFlow(flags, "towards_root"), 256 * i);
    });
    return new Promise<Uint32Array>((res) => {
      this.onSuggest = res;
      const msg: SuggestMsg = { type: "suggest", cuts, lostPortal: lostP, lostHepatic: lostH, stride: 7 };
      this.worker.postMessage(msg);
    });
  }

  private planeCandidates(K = 400): CutSurface[] {
    const out: CutSurface[] = [];
    for (let i = 0; i < K; i++) {
      // Fibonacci sphere
      const z = 1 - (2 * (i + 0.5)) / K;
      const r = Math.sqrt(1 - z * z);
      const phi = i * Math.PI * (3 - Math.sqrt(5));
      out.push(this.planeFor(new THREE.Vector3(r * Math.cos(phi), r * Math.sin(phi), z)));
    }
    return out;
  }

  /**
   * Suggested cut that keeps the tumor plus margin on the removed side and
   * keeps the most functional liver. Flat: ~400 plane directions. Curved: the
   * 5 best directions, each bent into a bowl of several depths and widths.
   */
  async suggest(liverCentroid: THREE.Vector3, curved: boolean): Promise<CutSurface> {
    const t = this.tumors[0];
    if (!t) return cutFromPlane(new THREE.Vector3(1, 0, 0), liverCentroid.x, liverCentroid);
    if (!this.liver) return this.planeFor(t.centroid.clone().sub(liverCentroid).normalize());
    await this.ready;
    const planes = this.planeCandidates();
    const pc = await this.score(planes);
    const order = [...pc.keys()].sort((x, y) => pc[x] - pc[y]);
    if (!curved) return planes[order[0]];
    const cands: CutSurface[] = [];
    for (const i of order.slice(0, 5))
      for (const S of [35, 50, 70])
        for (let rise = 0; rise <= 90; rise += 10) cands.push(this.bowlFor(planes[i], rise, S));
    const cc = await this.score(cands);
    let best = 0;
    for (let i = 1; i < cands.length; i++) if (cc[i] < cc[best]) best = i;
    return cands[best];
  }

  async update(c: CutSurface) {
    await this.ready;
    const sign = this.resectSign(c);
    this.computeGraphs(c, sign);
    this.computeMargins(c, sign);
    const msg: UpdateMsg = {
      type: "update", seq: ++this.seq, cut: packCut(c), sign,
      lostPortal: this.trees.find((t) => t.graph.flow === "towards_leaves")?.flags.slice() ?? new Uint8Array(256),
      lostHepatic: this.trees.find((t) => t.graph.flow === "towards_root")?.flags.slice() ?? new Uint8Array(256),
    };
    if (!this.liver) {
      this.handle({
        type: "result", seq: msg.seq, ms: 0, liverMl: 0, remnantMl: 0, resectedMl: 0, devascularizedMl: 0,
        congestedMl: 0, functionalRemnantMl: 0, tumorMl: 0, tumorResectedMl: 0,
      });
      return;
    }
    if (this.busy) {
      this.pending = msg;
      return;
    }
    this.busy = true;
    this.worker.postMessage(msg);
  }

  private handle(r: Result) {
    this.busy = false;
    if (this.pending) {
      const m = this.pending;
      this.pending = null;
      this.busy = true;
      this.worker.postMessage(m);
    }
    const L = this.latest;
    this.onResult({
      ...r,
      remnantPercent: r.liverMl ? (100 * r.remnantMl) / r.liverMl : 0,
      functionalPercent: r.liverMl ? (100 * r.functionalRemnantMl) / r.liverMl : 0,
      margin_mm: L.margin, cutsTumor: L.cutsTumor, tumorsLeftBehind: L.left,
      cutBranches: L.cutBranches, hasTerritories: this.hasTerritories,
    });
  }

  private computeMargins(c: CutSurface, sign: number) {
    const e = evaluator(c);
    let margin = Infinity, cuts = false;
    const left: string[] = [];
    this.tumors.forEach((t, ti) => {
      let mn = Infinity, mx = -Infinity;
      for (let i = 0; i < t.verts.length; i += 3) {
        const s = e.dist(t.verts[i], t.verts[i + 1], t.verts[i + 2]) * sign;
        mn = Math.min(mn, s);
        mx = Math.max(mx, s);
      }
      if (mn < 0 && mx > 0) cuts = true;
      if (mx <= 0 && ti > 0) left.push(t.id);
      else margin = Math.min(margin, mn);
    });
    this.latest.margin = cuts ? Math.min(margin, 0) : margin;
    this.latest.cutsTumor = cuts;
    this.latest.left = left;
  }

  /** Lost-branch flags per tree for a surface. Pure: does not touch textures. */
  private lostFlags(c: CutSurface, sign: number): { flags: Map<string, Uint8Array>; cut: CutBranch[] } {
    const cut: CutBranch[] = [];
    const flags = new Map<string, Uint8Array>();
    const ev = evaluator(c);
    const a = new THREE.Vector3(), b = new THREE.Vector3(), x = new THREE.Vector3();
    const f = (v: THREE.Vector3) => ev.f(v.x, v.y, v.z) * sign;
    const inLiver = (v: THREE.Vector3) => !this.liver || this.liver.at(v) > 0;
    for (const t of this.trees) {
      const g = t.graph;
      const lost = new Uint8Array(g.branches.length);
      const crossed = new Uint8Array(g.branches.length);
      const fl = new Uint8Array(256);
      for (const bi of t.order) {
        const br = g.branches[bi];
        let crosses = false;
        for (let k = 0; k + 1 < br.nodes.length; k++) {
          a.fromArray(g.nodes[br.nodes[k]].p);
          b.fromArray(g.nodes[br.nodes[k + 1]].p);
          const fa = f(a), fb = f(b);
          if ((fa > 0) === (fb > 0)) continue;
          x.lerpVectors(a, b, fa / (fa - fb));
          // only cuts inside the liver count (the surface is unbounded)
          if (inLiver(x)) { crosses = true; break; }
        }
        // a branch that starts inside the removed liver is gone with it
        const start = a.fromArray(g.nodes[br.nodes[Math.min(1, br.nodes.length - 1)]].p);
        const startResected = f(start) > 0 && inLiver(start);
        // The cut branch keeps its upstream part, so its own territory stays
        // supplied; everything beyond the cut point (its children) is lost.
        const pi = t.parentIdx[bi];
        crossed[bi] = crosses ? 1 : 0;
        lost[bi] = (pi != null && (lost[pi] || crossed[pi])) || startResected ? 1 : 0;
        if (lost[bi] && br.id < 256) fl[br.id] = 1;
        if (crosses) {
          const r = br.meanRadius_mm ?? Math.max(...br.nodes.map((n) => g.nodes[n].r));
          cut.push({ vessel: t.vessel, branchId: br.id, name: br.name, radius_mm: r });
        }
      }
      flags.set(t.vessel, fl);
    }
    cut.sort((u, v) => v.radius_mm - u.radius_mm);
    return { flags, cut };
  }

  private flagsByFlow(flags: Map<string, Uint8Array>, flow: VesselGraph["flow"]): Uint8Array {
    const t = this.trees.find((x) => x.graph.flow === flow);
    return (t && flags.get(t.vessel)) || new Uint8Array(256);
  }

  private computeGraphs(c: CutSurface, sign: number) {
    const { flags, cut } = this.lostFlags(c, sign);
    for (const t of this.trees) {
      const fl = flags.get(t.vessel)!;
      t.flags.set(fl);
      const data = t.texture.image.data as Uint8Array;
      for (let i = 0; i < 256; i++) data[i * 4] = fl[i] * 255;
      t.texture.needsUpdate = true;
    }
    this.latest.cutBranches = cut;
  }

  dispose() {
    this.worker.terminate();
  }
}

/**
 * Crop a territory volume to its non-zero bounding box and upload it as an R8 3D texture.
 * Returns the texture and the world -> normalized texture-coordinate matrix.
 */
export function territoryTexture(vol: Volume): { tex: THREE.Data3DTexture; worldToTex: THREE.Matrix4 } {
  const [nx, ny, nz] = vol.dims;
  const d = vol.data;
  let x0 = nx, y0 = ny, z0 = nz, x1 = -1, y1 = -1, z1 = -1;
  for (let k = 0; k < nz; k++)
    for (let j = 0; j < ny; j++)
      for (let i = 0; i < nx; i++) {
        if (d[i + nx * (j + ny * k)] === 0) continue;
        if (i < x0) x0 = i; if (i > x1) x1 = i;
        if (j < y0) y0 = j; if (j > y1) y1 = j;
        if (k < z0) z0 = k; if (k > z1) z1 = k;
      }
  if (x1 < 0) { x0 = y0 = z0 = 0; x1 = y1 = z1 = 0; }
  const w = x1 - x0 + 1, h = y1 - y0 + 1, dd = z1 - z0 + 1;
  const out = new Uint8Array(w * h * dd);
  for (let k = 0; k < dd; k++)
    for (let j = 0; j < h; j++)
      for (let i = 0; i < w; i++) {
        out[i + w * (j + h * k)] = Math.min(255, d[x0 + i + nx * (y0 + j + ny * (z0 + k))]);
      }
  const tex = new THREE.Data3DTexture(out, w, h, dd);
  tex.format = THREE.RedFormat;
  tex.type = THREE.UnsignedByteType;
  tex.minFilter = tex.magFilter = THREE.NearestFilter;
  tex.unpackAlignment = 1;
  tex.needsUpdate = true;
  // world -> voxel -> cropped voxel -> [0,1] (voxel centers at (i+0.5)/w)
  const vox2world = new THREE.Matrix4().fromArray(vol.affine).transpose();
  const crop = new THREE.Matrix4().makeTranslation(-x0 + 0.5, -y0 + 0.5, -z0 + 0.5);
  const norm = new THREE.Matrix4().makeScale(1 / w, 1 / h, 1 / dd);
  const worldToTex = norm.multiply(crop).multiply(vox2world.invert());
  return { tex, worldToTex };
}
