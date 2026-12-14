import Module, { type ManifoldToplevel } from "manifold-3d";
import wasmUrl from "manifold-3d/manifold.wasm?url";
import * as THREE from "three";
import type { MeshData } from "../pkg/types";
import { heightAt } from "./cutmath";
import { localToWorld, type CutSurface } from "./surface";

let wasm: Promise<ManifoldToplevel> | null = null;

function manifold(): Promise<ManifoldToplevel> {
  wasm ??= Module({ locateFile: () => wasmUrl }).then((m) => {
    m.setup();
    return m;
  });
  return wasm;
}

/** Start loading the WASM module early so the first cut is not delayed. */
export function preloadBoolean() {
  void manifold();
}

/** Grid coordinates: dense over the control grid, coarse out to +-L. */
function axis(S: number, L: number, n: number): number[] {
  const inner = S * 1.3;
  const xs = [-L];
  for (let i = 0; i <= n; i++) xs.push(-inner + (2 * inner * i) / n);
  xs.push(L);
  return xs;
}

/**
 * Closed solid of the removed side of the surface: { z_local > h } when
 * sign > 0, { z_local < h } otherwise, inside a large box. World coordinates.
 */
function cutterMesh(c: CutSurface, sign: number, L = 400, depth = 500, n = 48): MeshData {
  const xs = axis(c.S, L, n);
  const N = xs.length;
  const m = localToWorld(c);
  const pos: number[] = [];
  const v = new THREE.Vector3();
  // layer 0 = lower face, layer 1 = upper face
  for (let layer = 0; layer < 2; layer++)
    for (let j = 0; j < N; j++)
      for (let i = 0; i < N; i++) {
        const h = heightAt(c.S, c.h, xs[i], xs[j]).z;
        const z = sign > 0 ? (layer === 0 ? h : depth) : (layer === 0 ? -depth : h);
        v.set(xs[i], xs[j], z).applyMatrix4(m);
        pos.push(v.x, v.y, v.z);
      }
  const id = (layer: number, i: number, j: number) => layer * N * N + j * N + i;
  const tri: number[] = [];
  for (let j = 0; j + 1 < N; j++)
    for (let i = 0; i + 1 < N; i++) {
      const a0 = id(0, i, j), b0 = id(0, i + 1, j), c0 = id(0, i + 1, j + 1), d0 = id(0, i, j + 1);
      tri.push(a0, c0, b0, a0, d0, c0); // lower face, normal -z
      const a1 = id(1, i, j), b1 = id(1, i + 1, j), c1 = id(1, i + 1, j + 1), d1 = id(1, i, j + 1);
      tri.push(a1, b1, c1, a1, c1, d1); // upper face, normal +z
    }
  // boundary loop, counter-clockwise seen from +z
  const loop: [number, number][] = [];
  for (let i = 0; i < N - 1; i++) loop.push([i, 0]);
  for (let j = 0; j < N - 1; j++) loop.push([N - 1, j]);
  for (let i = N - 1; i > 0; i--) loop.push([i, N - 1]);
  for (let j = N - 1; j > 0; j--) loop.push([0, j]);
  for (let k = 0; k < loop.length; k++) {
    const [pi, pj] = loop[k];
    const [qi, qj] = loop[(k + 1) % loop.length];
    const p0 = id(0, pi, pj), q0 = id(0, qi, qj), p1 = id(1, pi, pj), q1 = id(1, qi, qj);
    tri.push(p0, q0, q1, p0, q1, p1);
  }
  // the local frame is a rotation (det > 0), so orientation is preserved
  return { positions: new Float32Array(pos), indices: new Uint32Array(tri) };
}

export interface SplitResult {
  remnant: MeshData;
  resected: MeshData;
  ms: number;
}

/** Cut the (watertight) liver mesh with the surface. The resected part is the side where f * sign > 0. */
export async function splitLiver(liver: MeshData, c: CutSurface, sign: number): Promise<SplitResult> {
  const t0 = performance.now();
  const M = await manifold();
  const toManifold = (d: MeshData) =>
    new M.Manifold(new M.Mesh({ numProp: 3, vertProperties: d.positions, triVerts: d.indices }));
  const liverM = toManifold(liver);
  if (liverM.status() !== "NoError") throw new Error(`liver mesh is not manifold (${liverM.status()})`);
  const cutter = toManifold(cutterMesh(c, sign));
  if (cutter.status() !== "NoError") throw new Error(`cutter mesh is invalid (${cutter.status()})`);
  const res = liverM.intersect(cutter);
  const rem = liverM.subtract(cutter);
  const cutterID = cutter.originalID();
  const out = (x: InstanceType<ManifoldToplevel["Manifold"]>): MeshData => {
    const mesh = x.getMesh();
    const np = mesh.numProp;
    const nv = mesh.vertProperties.length / np;
    const positions = new Float32Array(nv * 3);
    for (let i = 0; i < nv; i++) {
      positions[3 * i] = mesh.vertProperties[np * i];
      positions[3 * i + 1] = mesh.vertProperties[np * i + 1];
      positions[3 * i + 2] = mesh.vertProperties[np * i + 2];
    }
    // Faces from the cutter vs. the liver. Vertices are not shared across
    // runs with different origins, so the rim is found by matching positions.
    const cutFace = new Float32Array(nv);
    const tv = mesh.triVerts;
    for (let r = 0; r < mesh.runOriginalID.length; r++) {
      if (mesh.runOriginalID[r] !== cutterID) continue;
      for (let k = mesh.runIndex[r]; k < mesh.runIndex[r + 1]; k++) cutFace[tv[k]] = 1;
    }
    const key = (i: number) =>
      `${Math.round(positions[3 * i] * 1e3)},${Math.round(positions[3 * i + 1] * 1e3)},${Math.round(positions[3 * i + 2] * 1e3)}`;
    const seen = new Map<string, number>(); // bit 1: liver vertex, bit 2: cut vertex
    for (let i = 0; i < nv; i++) {
      const k = key(i);
      seen.set(k, (seen.get(k) ?? 0) | (cutFace[i] ? 2 : 1));
    }
    const rim = new Float32Array(nv);
    for (let i = 0; i < nv; i++) if (seen.get(key(i)) === 3) rim[i] = 1;
    return { positions, indices: tv.slice(), cutFace, rim };
  };
  const result = { remnant: out(rem), resected: out(res), ms: performance.now() - t0 };
  for (const x of [liverM, cutter, res, rem]) x.delete();
  return result;
}
