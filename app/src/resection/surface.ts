import * as THREE from "three";
import { heightAt, heightZ } from "./cutmath";

export { heightAt };

/**
 * Resection surface (F3). A frame (origin + rotation) whose local XY plane is
 * the base plane and local +Z its normal, plus a 3x3 grid of heights at
 * u, v in {-S, 0, S}. The surface is z = h(u, v), with biquadratic Lagrange
 * interpolation inside the grid and (u, v) clamped outside it, so it stays
 * flat beyond the control points. All heights 0 gives a plane.
 *
 * f(p) = z_local(p) - h(u, v). The same function is evaluated in the shader,
 * in the volume worker and for the vessel graphs.
 */
export interface CutSurface {
  origin: THREE.Vector3;
  quat: THREE.Quaternion;
  /** half size of the control grid (mm) */
  S: number;
  /** heights (mm), index 3 * j + i with i along u, j along v */
  h: number[];
}

export const PACKED_LEN = 22; // 12 (world->local 3x4, row-major) + S + 9 heights

export function flatHeights(): number[] {
  return [0, 0, 0, 0, 0, 0, 0, 0, 0];
}

export function cloneCut(c: CutSurface): CutSurface {
  return { origin: c.origin.clone(), quat: c.quat.clone(), S: c.S, h: [...c.h] };
}

export function localToWorld(c: CutSurface): THREE.Matrix4 {
  return new THREE.Matrix4().compose(c.origin, c.quat, new THREE.Vector3(1, 1, 1));
}

export function worldToLocal(c: CutSurface): THREE.Matrix4 {
  return localToWorld(c).invert();
}

export function normalOf(c: CutSurface): THREE.Vector3 {
  return new THREE.Vector3(0, 0, 1).applyQuaternion(c.quat).normalize();
}

/** Fast evaluator of f(p) for one surface. */
export function evaluator(c: CutSurface) {
  const e = worldToLocal(c).elements; // column-major
  const S = c.S, h = c.h;
  const flat = h.every((x) => x === 0);
  return {
    f(x: number, y: number, z: number): number {
      const lz = e[2] * x + e[6] * y + e[10] * z + e[14];
      if (flat) return lz;
      const lx = e[0] * x + e[4] * y + e[8] * z + e[12];
      const ly = e[1] * x + e[5] * y + e[9] * z + e[13];
      return lz - heightZ(S, h, lx, ly);
    },
    /** first-order distance to the surface: f / |grad f| */
    dist(x: number, y: number, z: number): number {
      const lx = e[0] * x + e[4] * y + e[8] * z + e[12];
      const ly = e[1] * x + e[5] * y + e[9] * z + e[13];
      const lz = e[2] * x + e[6] * y + e[10] * z + e[14];
      const r = heightAt(S, h, lx, ly);
      return (lz - r.z) / Math.sqrt(1 + r.zu * r.zu + r.zv * r.zv);
    },
  };
}

/** Pack for the worker: world->local rows 0..2 (row-major), S, heights. */
export function packCut(c: CutSurface, out = new Float32Array(PACKED_LEN), off = 0): Float32Array {
  const e = worldToLocal(c).elements;
  for (let r = 0; r < 3; r++) for (let col = 0; col < 4; col++) out[off + 4 * r + col] = e[4 * col + r];
  out[off + 12] = c.S;
  for (let k = 0; k < 9; k++) out[off + 13 + k] = c.h[k];
  return out;
}

/** Surface from a plane n.p = d, with its origin at the projection of `near`. */
export function cutFromPlane(n: THREE.Vector3, d: number, near: THREE.Vector3, S = 60): CutSurface {
  const nn = n.clone().normalize();
  const origin = near.clone().sub(nn.clone().multiplyScalar(nn.dot(near) - d));
  const quat = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), nn);
  return { origin, quat, S, h: flatHeights() };
}
