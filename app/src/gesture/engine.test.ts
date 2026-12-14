import { describe, expect, it } from "vitest";
import { GestureEngine, type GestureEvent, type HandIn } from "./engine";

/** Synthetic hand in camera-image coordinates. Palm (wrist -> middle MCP) = `palm`. */
function hand(cx: number, cy: number, opts: { pinch?: boolean; fist?: boolean; palm?: number } = {}): HandIn {
  const palm = opts.palm ?? 0.12;
  const pts: [number, number][] = Array.from({ length: 21 }, () => [cx, cy - palm * 0.5]);
  pts[0] = [cx, cy + palm]; // wrist
  pts[9] = [cx, cy]; // middle finger MCP
  if (opts.pinch) {
    pts[4] = [cx + 0.2 * palm, cy - 0.5 * palm];
    pts[8] = [cx + 0.22 * palm, cy - 0.52 * palm];
  } else {
    pts[4] = [cx - 0.7 * palm, cy - 0.1 * palm];
    pts[8] = [cx + 0.1 * palm, cy - 1.0 * palm];
  }
  return {
    lm: pts.flatMap(([x, y]) => [x, y, 0]),
    gesture: opts.fist ? "Closed_Fist" : "Open_Palm",
    gestureScore: 0.9,
  };
}

function run(e: GestureEngine, frames: { t: number; hands: HandIn[] }[]): GestureEvent[] {
  return frames.flatMap((f) => e.update(f.hands, f.t).events);
}

const fists = (t: number) => ({ t, hands: [hand(0.35, 0.5, { fist: true }), hand(0.65, 0.5, { fist: true })] });

function activate(e: GestureEngine, t0 = 0): number {
  const frames = [];
  for (let t = t0; t <= t0 + 1100; t += 33) frames.push(fists(t));
  run(e, frames);
  // open the hands again, and wait out the cooldown
  run(e, [{ t: t0 + 1150, hands: [] }, { t: t0 + 1500, hands: [] }]);
  return t0 + 1500;
}

describe("GestureEngine", () => {
  it("ignores pinch-drag while locked", () => {
    const e = new GestureEngine();
    const ev = run(e, Array.from({ length: 20 }, (_, i) => ({ t: i * 33, hands: [hand(0.5 + i * 0.01, 0.5, { pinch: true })] })));
    expect(e.active).toBe(false);
    expect(ev.filter((x) => x.type === "rotate")).toHaveLength(0);
  });

  it("G0: two fists held 1 s toggles once", () => {
    const e = new GestureEngine();
    const frames = [];
    for (let t = 0; t <= 2500; t += 33) frames.push(fists(t));
    const ev = run(e, frames);
    expect(ev.filter((x) => x.type === "state")).toEqual([{ type: "state", active: true }]);
    expect(e.active).toBe(true);
  });

  it("G0: a short fist hold does nothing", () => {
    const e = new GestureEngine();
    const frames = [];
    for (let t = 0; t <= 600; t += 33) frames.push(fists(t));
    frames.push({ t: 640, hands: [] });
    run(e, frames);
    expect(e.active).toBe(false);
  });

  it("G1: pinch + drag rotates after the dead zone, inertia on release", () => {
    const e = new GestureEngine();
    let t = activate(e);
    const frames = [];
    for (let i = 0; i < 30; i++) frames.push({ t: (t += 33), hands: [hand(0.4 + i * 0.008, 0.5, { pinch: true })] });
    frames.push({ t: (t += 33), hands: [hand(0.64, 0.5)] }); // release
    const ev = run(e, frames);
    const rot = ev.filter((x) => x.type === "rotate");
    expect(rot.length).toBeGreaterThan(10);
    // camera x is mirrored: moving right in the image = moving left on screen
    const dx = rot.reduce((s, x) => s + (x.type === "rotate" ? x.dx : 0), 0);
    expect(dx).toBeLessThan(-0.1);
    const end = ev.find((x) => x.type === "rotateEnd");
    expect(end && end.type === "rotateEnd" && end.vx < 0).toBe(true);
  });

  it("G1: a tiny pinch movement stays inside the dead zone", () => {
    const e = new GestureEngine();
    let t = activate(e);
    const frames = [];
    for (let i = 0; i < 10; i++) frames.push({ t: (t += 33), hands: [hand(0.5 + i * 0.0005, 0.5, { pinch: true })] });
    expect(run(e, frames).filter((x) => x.type === "rotate")).toHaveLength(0);
  });

  it("G2: two-hand pinch spreading apart zooms in", () => {
    const e = new GestureEngine();
    let t = activate(e);
    const frames = [];
    for (let i = 0; i < 20; i++) {
      frames.push({ t: (t += 33), hands: [hand(0.4 - i * 0.005, 0.5, { pinch: true }), hand(0.6 + i * 0.005, 0.5, { pinch: true })] });
    }
    const ev = run(e, frames);
    const f = ev.reduce((p, x) => p * (x.type === "zoom" ? x.factor : 1), 1);
    expect(f).toBeGreaterThan(1.3);
    expect(ev.filter((x) => x.type === "rotate")).toHaveLength(0);
  });

  it("ignores one-hand gestures while two hands are visible", () => {
    const e = new GestureEngine();
    let t = activate(e);
    const frames = [];
    for (let i = 0; i < 20; i++) frames.push({ t: (t += 33), hands: [hand(0.3 + i * 0.01, 0.5, { pinch: true }), hand(0.8, 0.5)] });
    expect(run(e, frames).filter((x) => x.type === "rotate" || x.type === "zoom")).toHaveLength(0);
  });

  it("ignores small, far-away hands", () => {
    const e = new GestureEngine();
    const frames = [];
    for (let t = 0; t <= 1500; t += 33) {
      frames.push({ t, hands: [hand(0.35, 0.5, { fist: true, palm: 0.03 }), hand(0.65, 0.5, { fist: true, palm: 0.03 })] });
    }
    run(e, frames);
    expect(e.active).toBe(false);
  });

  it("locks itself after 30 s without hands", () => {
    const e = new GestureEngine();
    const t = activate(e);
    const ev = run(e, [{ t: t + 29_000, hands: [] }, { t: t + 31_000, hands: [] }]);
    expect(ev).toContainEqual({ type: "state", active: false });
    expect(e.active).toBe(false);
  });
});
