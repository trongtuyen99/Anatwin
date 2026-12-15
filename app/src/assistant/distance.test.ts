import { describe, expect, it } from "vitest";
import { minVertexDistance } from "./distance";

function brute(a: Float32Array, b: Float32Array) {
  let best = Infinity;
  for (let i = 0; i < a.length; i += 3)
    for (let j = 0; j < b.length; j += 3) best = Math.min(best, Math.hypot(a[i] - b[j], a[i + 1] - b[j + 1], a[i + 2] - b[j + 2]));
  return best;
}
// deterministic pseudo-random cloud
function cloud(n: number, cx: number, r: number, seed: number) {
  let s = seed;
  const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
  const out = new Float32Array(3 * n);
  for (let i = 0; i < 3 * n; i += 3) {
    out[i] = cx + (rnd() - 0.5) * r;
    out[i + 1] = (rnd() - 0.5) * r;
    out[i + 2] = (rnd() - 0.5) * r * 0.3;
  }
  return out;
}

describe("minVertexDistance", () => {
  it("matches brute force for near, touching and far sets", () => {
    for (const [cx, seed] of [[0, 1], [35, 2], [120, 3], [400, 4]]) {
      const a = cloud(3000, 0, 60, seed), b = cloud(2500, cx, 50, seed + 10);
      expect(minVertexDistance(a, b)).toBeCloseTo(brute(a, b), 4);
    }
  });
});
