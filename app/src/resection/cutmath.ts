// Pure math shared by the main thread and the volume worker (no three.js import).

/** Height of the 3x3 biquadratic surface and its partial derivatives at local (u, v). */
export function heightAt(S: number, h: ArrayLike<number>, u: number, v: number, off = 0) {
  let tu = u / S, tv = v / S;
  const cu = tu < -1 || tu > 1, cv = tv < -1 || tv > 1;
  tu = tu < -1 ? -1 : tu > 1 ? 1 : tu;
  tv = tv < -1 ? -1 : tv > 1 ? 1 : tv;
  const u0 = 0.5 * tu * (tu - 1), u1 = 1 - tu * tu, u2 = 0.5 * tu * (tu + 1);
  const v0 = 0.5 * tv * (tv - 1), v1 = 1 - tv * tv, v2 = 0.5 * tv * (tv + 1);
  const r0 = u0 * h[off] + u1 * h[off + 1] + u2 * h[off + 2];
  const r1 = u0 * h[off + 3] + u1 * h[off + 4] + u2 * h[off + 5];
  const r2 = u0 * h[off + 6] + u1 * h[off + 7] + u2 * h[off + 8];
  const z = v0 * r0 + v1 * r1 + v2 * r2;
  let zu = 0, zv = 0;
  if (!cu) {
    const a = tu - 0.5, b = -2 * tu, c = tu + 0.5;
    zu = (v0 * (a * h[off] + b * h[off + 1] + c * h[off + 2]) +
      v1 * (a * h[off + 3] + b * h[off + 4] + c * h[off + 5]) +
      v2 * (a * h[off + 6] + b * h[off + 7] + c * h[off + 8])) / S;
  }
  if (!cv) zv = ((tv - 0.5) * r0 + -2 * tv * r1 + (tv + 0.5) * r2) / S;
  return { z, zu, zv };
}

/** Height only (no derivatives, no allocation): the per-voxel hot path. */
export function heightZ(S: number, h: ArrayLike<number>, u: number, v: number, off = 0): number {
  let tu = u / S, tv = v / S;
  tu = tu < -1 ? -1 : tu > 1 ? 1 : tu;
  tv = tv < -1 ? -1 : tv > 1 ? 1 : tv;
  const u0 = 0.5 * tu * (tu - 1), u1 = 1 - tu * tu, u2 = 0.5 * tu * (tu + 1);
  const v0 = 0.5 * tv * (tv - 1), v1 = 1 - tv * tv, v2 = 0.5 * tv * (tv + 1);
  return v0 * (u0 * h[off] + u1 * h[off + 1] + u2 * h[off + 2]) +
    v1 * (u0 * h[off + 3] + u1 * h[off + 4] + u2 * h[off + 5]) +
    v2 * (u0 * h[off + 6] + u1 * h[off + 7] + u2 * h[off + 8]);
}

/**
 * f(p) for a packed surface: [world->local 3x4 row-major (12), S, 9 heights].
 * Positive above the surface (local +Z side).
 */
export function evalPacked(pk: ArrayLike<number>, off: number, x: number, y: number, z: number): number {
  const lz = pk[off + 8] * x + pk[off + 9] * y + pk[off + 10] * z + pk[off + 11];
  const lx = pk[off] * x + pk[off + 1] * y + pk[off + 2] * z + pk[off + 3];
  const ly = pk[off + 4] * x + pk[off + 5] * y + pk[off + 6] * z + pk[off + 7];
  return lz - heightZ(pk[off + 12], pk, lx, ly, off + 13);
}

export function isFlatPacked(pk: ArrayLike<number>, off: number): boolean {
  for (let k = 0; k < 9; k++) if (pk[off + 13 + k] !== 0) return false;
  return true;
}
