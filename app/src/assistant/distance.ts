/**
 * Shortest distance (mm) between two vertex sets, exact over the vertices.
 * - An upper bound from sampled points sets the grid cell size.
 * - A points are visited by increasing distance to B's bounding box and the
 *   loop stops once that lower bound exceeds the best distance.
 * - Each point searches rings of grid cells around it, pruned the same way.
 */
export function minVertexDistance(a: Float32Array, b: Float32Array): number {
  if (!a.length || !b.length) return Infinity;
  if (a.length > b.length) [a, b] = [b, a]; // grid the larger set

  let best2 = Infinity;
  const sa = 3 * Math.max(1, Math.floor(a.length / 3 / 200)), sb = 3 * Math.max(1, Math.floor(b.length / 3 / 2000));
  for (let i = 0; i < a.length; i += sa)
    for (let j = 0; j < b.length; j += sb) {
      const dx = a[i] - b[j], dy = a[i + 1] - b[j + 1], dz = a[i + 2] - b[j + 2];
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 < best2) best2 = d2;
    }
  const cell = Math.max(2, Math.sqrt(best2) / 3);

  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < b.length; i += 3)
    for (let c = 0; c < 3; c++) {
      if (b[i + c] < lo[c]) lo[c] = b[i + c];
      if (b[i + c] > hi[c]) hi[c] = b[i + c];
    }
  const dims = [0, 1, 2].map((c) => Math.floor((hi[c] - lo[c]) / cell) + 1);
  const cellOf = (v: number, c: number) => Math.floor((v - lo[c]) / cell);
  const grid = new Map<number, number[]>();
  for (let j = 0; j < b.length; j += 3) {
    const k = cellOf(b[j], 0) + dims[0] * (cellOf(b[j + 1], 1) + dims[1] * cellOf(b[j + 2], 2));
    let list = grid.get(k);
    if (!list) grid.set(k, (list = []));
    list.push(j);
  }

  // A points by distance to B's box
  const n = a.length / 3;
  const lb2 = new Float64Array(n);
  for (let p = 0; p < n; p++) {
    let s = 0;
    for (let c = 0; c < 3; c++) {
      const v = a[3 * p + c];
      const d = v < lo[c] ? lo[c] - v : v > hi[c] ? v - hi[c] : 0;
      s += d * d;
    }
    lb2[p] = s;
  }
  const order = Array.from({ length: n }, (_, p) => p).sort((x, y) => lb2[x] - lb2[y]);

  for (const p of order) {
    if (lb2[p] >= best2) break;
    const x = a[3 * p], y = a[3 * p + 1], z = a[3 * p + 2];
    const ci = cellOf(x, 0), cj = cellOf(y, 1), ck = cellOf(z, 2);
    for (let r = 0; ; r++) {
      if (r > 1 && ((r - 1) * cell) ** 2 >= best2) break;
      if (r > dims[0] + dims[1] + dims[2] + Math.abs(ci) + Math.abs(cj) + Math.abs(ck)) break;
      for (let di = -r; di <= r; di++) {
        const i = ci + di;
        if (i < 0 || i >= dims[0]) continue;
        for (let dj = -r; dj <= r; dj++) {
          const j = cj + dj;
          if (j < 0 || j >= dims[1]) continue;
          const onShell = Math.abs(di) === r || Math.abs(dj) === r;
          for (let dk = -r; dk <= r; dk += onShell ? 1 : 2 * r || 1) {
            const k = ck + dk;
            if (k < 0 || k >= dims[2]) continue;
            const list = grid.get(i + dims[0] * (j + dims[1] * k));
            if (!list) continue;
            for (const q of list) {
              const dx = x - b[q], dy = y - b[q + 1], dz = z - b[q + 2];
              const d2 = dx * dx + dy * dy + dz * dz;
              if (d2 < best2) best2 = d2;
            }
          }
        }
      }
    }
  }
  return Math.sqrt(best2);
}
