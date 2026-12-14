/// <reference lib="webworker" />
import { evalPacked, isFlatPacked } from "./cutmath";
// Counts liver voxels on each side of the resection plane (F3, <= 100 ms per update).

export interface InitMsg {
  type: "init";
  dims: [number, number, number];
  affine: number[]; // voxel -> RAS, row-major 4x4
  portal: Uint16Array; // territory ids; > 0 marks a liver voxel
  hepatic?: Uint16Array;
  anatomy?: Uint8Array;
  tumorValues: number[];
}

export interface UpdateMsg {
  type: "update";
  seq: number;
  cut: Float32Array; // packed surface (see cutmath.ts)
  sign: number; // f * sign > 0 on the resected side
  lostPortal: Uint8Array; // per branch id, 1 = no inflow
  lostHepatic: Uint8Array; // per branch id, 1 = no outflow
}

export interface SuggestMsg {
  type: "suggest";
  cuts: Float32Array; // PACKED_LEN floats per candidate; f > 0 side is removed
  lostPortal: Uint8Array; // 256 flags per candidate
  lostHepatic: Uint8Array;
  stride: number; // voxel subsampling
}

export interface SuggestResult {
  type: "suggest";
  counts: Uint32Array; // non-functional liver voxels per candidate (removed + lost)
}

export interface Result {
  type: "result";
  seq: number;
  ms: number;
  liverMl: number; // without tumors
  remnantMl: number;
  resectedMl: number;
  devascularizedMl: number; // remnant voxels whose portal branch is lost
  congestedMl: number; // remnant voxels whose hepatic branch is lost
  functionalRemnantMl: number;
  tumorMl: number;
  tumorResectedMl: number;
}

let N = 0;
let X: Float32Array, Y: Float32Array, Z: Float32Array;
let P: Uint8Array, H: Uint8Array, T: Uint8Array;
let voxelMl = 0;

function init(m: InitMsg) {
  const [nx, ny, nz] = m.dims;
  const a = m.affine;
  voxelMl =
    Math.abs(
      a[0] * (a[5] * a[10] - a[6] * a[9]) - a[1] * (a[4] * a[10] - a[6] * a[8]) + a[2] * (a[4] * a[9] - a[5] * a[8]),
    ) / 1000;
  let n = 0;
  for (let i = 0; i < m.portal.length; i++) if (m.portal[i] > 0) n++;
  N = n;
  X = new Float32Array(n); Y = new Float32Array(n); Z = new Float32Array(n);
  P = new Uint8Array(n); H = new Uint8Array(n); T = new Uint8Array(n);
  const tumor = new Uint8Array(256);
  for (const v of m.tumorValues) tumor[v] = 1;
  let o = 0;
  for (let k = 0; k < nz; k++)
    for (let j = 0; j < ny; j++)
      for (let i = 0; i < nx; i++) {
        const idx = i + nx * (j + ny * k);
        const p = m.portal[idx];
        if (p === 0) continue;
        X[o] = a[0] * i + a[1] * j + a[2] * k + a[3];
        Y[o] = a[4] * i + a[5] * j + a[6] * k + a[7];
        Z[o] = a[8] * i + a[9] * j + a[10] * k + a[11];
        P[o] = Math.min(p, 255);
        H[o] = m.hepatic ? Math.min(m.hepatic[idx], 255) : 0;
        T[o] = m.anatomy ? tumor[m.anatomy[idx]] : 0;
        o++;
      }
}

const PACKED = 22;

/** f(p) per voxel for one surface, into F (flat surfaces skip the height term). */
let F = new Float32Array(0);
function evalAll(pk: Float32Array, off: number, stride: number) {
  if (F.length !== N) F = new Float32Array(N);
  if (isFlatPacked(pk, off)) {
    const a = pk[off + 8], b = pk[off + 9], c = pk[off + 10], d = pk[off + 11];
    for (let i = 0; i < N; i += stride) F[i] = a * X[i] + b * Y[i] + c * Z[i] + d;
  } else {
    for (let i = 0; i < N; i += stride) F[i] = evalPacked(pk, off, X[i], Y[i], Z[i]);
  }
}

function update(m: UpdateMsg): Result {
  const t0 = performance.now();
  evalAll(m.cut, 0, 1);
  const s = m.sign;
  const lp = m.lostPortal, lh = m.lostHepatic;
  let liver = 0, rem = 0, res = 0, dev = 0, con = 0, lostAny = 0, tum = 0, tumRes = 0;
  for (let i = 0; i < N; i++) {
    const resected = F[i] * s > 0;
    if (T[i]) {
      tum++;
      if (resected) tumRes++;
      continue;
    }
    liver++;
    if (resected) { res++; continue; }
    rem++;
    const a = lp[P[i]], b = lh[H[i]];
    dev += a; con += b;
    if (a | b) lostAny++;
  }
  return {
    type: "result", seq: m.seq, ms: performance.now() - t0,
    liverMl: liver * voxelMl, remnantMl: rem * voxelMl, resectedMl: res * voxelMl,
    devascularizedMl: dev * voxelMl, congestedMl: con * voxelMl,
    functionalRemnantMl: (rem - lostAny) * voxelMl,
    tumorMl: tum * voxelMl, tumorResectedMl: tumRes * voxelMl,
  };
}

function suggest(m: SuggestMsg): SuggestResult {
  const n = m.cuts.length / PACKED;
  const counts = new Uint32Array(n);
  for (let c = 0; c < n; c++) {
    evalAll(m.cuts, c * PACKED, m.stride);
    const lp = m.lostPortal.subarray(256 * c, 256 * c + 256);
    const lh = m.lostHepatic.subarray(256 * c, 256 * c + 256);
    let k = 0;
    for (let i = 0; i < N; i += m.stride) {
      if (T[i]) continue;
      if (F[i] > 0 || lp[P[i]] || lh[H[i]]) k++;
    }
    counts[c] = k;
  }
  return { type: "suggest", counts };
}

self.onmessage = (e: MessageEvent<InitMsg | UpdateMsg | SuggestMsg>) => {
  const m = e.data;
  if (m.type === "init") {
    init(m);
    self.postMessage({ type: "ready", voxels: N });
  } else if (m.type === "suggest") {
    self.postMessage(suggest(m));
  } else {
    self.postMessage(update(m));
  }
};
