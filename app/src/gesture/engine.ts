import { OneEuro, OneEuro2 } from "./oneEuro";

/**
 * Gesture state machine for the guest-level gestures of PRD F11:
 *  G0  two fists held 1 s: Locked <-> Controlling (auto-lock after 30 s without hands)
 *  G1  one-hand pinch + drag: rotate, with inertia on release
 *  G2  two-hand pinch, change hand distance: zoom
 * Pure logic: frames in, events out. No DOM, no three.js.
 */

export interface HandIn {
  /** 21 x (x, y, z) in camera-image coordinates (x not mirrored) */
  lm: number[];
  gesture: string;
  gestureScore: number;
}

export interface HandView {
  /** landmarks mirrored to the user's view, x/y in [0, 1] */
  pts: [number, number][];
  pinching: boolean;
  fist: boolean;
  palm: number;
}

export type GestureEvent =
  | { type: "state"; active: boolean }
  | { type: "rotate"; dx: number; dy: number } // fraction of image width/height
  | { type: "rotateEnd"; vx: number; vy: number } // per second, for inertia
  | { type: "zoom"; factor: number } // > 1: closer
  | { type: "name"; text: string }; // gesture name to flash

export interface EngineOut {
  events: GestureEvent[];
  hands: HandView[];
  active: boolean;
  /** 0..1 progress of a hold gesture (G0), or null */
  hold: number | null;
  /** hand near an image edge: which edges */
  edges: { left: boolean; right: boolean; top: boolean; bottom: boolean };
}

export const CONFIG = {
  holdMs: 1000,
  autoLockMs: 30_000,
  cooldownMs: 300,
  pinchIn: 0.28, // thumb-index distance / palm size
  pinchOut: 0.42,
  deadzone: 0.015, // image fraction before a pinch becomes a drag
  minPalm: 0.06, // ignore small (far) hands: palm size as image-height fraction
  edge: 0.04,
};

const dist = (a: [number, number], b: [number, number]) => Math.hypot(a[0] - b[0], a[1] - b[1]);

export class GestureEngine {
  active = false;
  private aspect = 16 / 9;
  private pinched = new Map<number, boolean>(); // by slot (sorted left->right)
  private holdStart: number | null = null;
  private holdDone = false; // wait for fists to open before another toggle
  private cooldownUntil = 0;
  private lastSeen = 0;
  private drag: { start: [number, number]; last: [number, number]; moved: boolean; vx: number; vy: number; t: number } | null = null;
  private zoomDist: number | null = null;
  private filters = [new OneEuro2(1.2, 8)];
  private zoomFilter = new OneEuro(1.0, 0.5);

  setAspect(a: number) {
    this.aspect = a;
  }

  private view(h: HandIn): HandView {
    const pts: [number, number][] = [];
    for (let i = 0; i < 21; i++) pts.push([1 - h.lm[3 * i], h.lm[3 * i + 1]]);
    // distances in height units: x scaled by aspect
    const p = (i: number): [number, number] => [pts[i][0] * this.aspect, pts[i][1]];
    const palm = dist(p(0), p(9));
    const fist = h.gesture === "Closed_Fist" && h.gestureScore > 0.55;
    return { pts, pinching: false, fist, palm };
  }

  update(hands: HandIn[], now: number): EngineOut {
    const events: GestureEvent[] = [];
    let views = hands.map((h) => this.view(h)).filter((v) => v.palm >= CONFIG.minPalm);
    // keep the two biggest (closest) hands, ordered left -> right on screen
    views = views.sort((a, b) => b.palm - a.palm).slice(0, 2).sort((a, b) => a.pts[0][0] - b.pts[0][0]);

    // pinch with hysteresis, per screen slot
    views.forEach((v, i) => {
      const s = (k: number): [number, number] => [v.pts[k][0] * this.aspect, v.pts[k][1]];
      const r = dist(s(4), s(8)) / v.palm;
      const was = this.pinched.get(i) ?? false;
      v.pinching = !v.fist && (was ? r < CONFIG.pinchOut : r < CONFIG.pinchIn);
      this.pinched.set(i, v.pinching);
    });
    for (let i = views.length; i < 2; i++) this.pinched.set(i, false);

    if (views.length) this.lastSeen = now;
    let hold: number | null = null;
    const cooling = now < this.cooldownUntil;

    // ---- G0: two fists held --------------------------------------------------
    const twoFists = views.length === 2 && views.every((v) => v.fist);
    if (!twoFists) {
      this.holdStart = null;
      this.holdDone = false;
    } else if (!this.holdDone && !cooling) {
      this.holdStart ??= now;
      hold = Math.min(1, (now - this.holdStart) / CONFIG.holdMs);
      if (hold >= 1) {
        this.active = !this.active;
        this.holdDone = true;
        this.cooldownUntil = now + CONFIG.cooldownMs;
        this.endDrag(events);
        this.zoomDist = null;
        events.push({ type: "state", active: this.active }, { type: "name", text: this.active ? "Controlling" : "Locked" });
        hold = null;
      }
    }

    // ---- auto lock ---------------------------------------------------------------
    if (this.active && now - this.lastSeen > CONFIG.autoLockMs) {
      this.active = false;
      this.endDrag(events);
      events.push({ type: "state", active: false }, { type: "name", text: "Locked (no hands)" });
    }

    if (this.active && !cooling && !twoFists) {
      if (views.length === 2) {
        // one-hand gestures are ignored while two hands are visible
        this.endDrag(events);
        this.twoHands(views, now, events);
      } else {
        this.zoomDist = null;
        if (views.length === 1) this.oneHand(views[0], now, events);
        else this.endDrag(events);
      }
    } else if (!this.active) {
      this.endDrag(events);
      this.zoomDist = null;
    }

    const edges = { left: false, right: false, top: false, bottom: false };
    for (const v of views) {
      const c = v.pts[9];
      if (c[0] < CONFIG.edge) edges.left = true;
      if (c[0] > 1 - CONFIG.edge) edges.right = true;
      if (c[1] < CONFIG.edge) edges.top = true;
      if (c[1] > 1 - CONFIG.edge) edges.bottom = true;
    }
    return { events, hands: views, active: this.active, hold, edges };
  }

  private pinchPoint(v: HandView): [number, number] {
    return [(v.pts[4][0] + v.pts[8][0]) / 2, (v.pts[4][1] + v.pts[8][1]) / 2];
  }

  private oneHand(v: HandView, now: number, events: GestureEvent[]) {
    if (!v.pinching) return this.endDrag(events);
    const raw = this.pinchPoint(v);
    const p = this.filters[0].filter(raw[0], raw[1], now);
    if (!this.drag) {
      this.drag = { start: p, last: p, moved: false, vx: 0, vy: 0, t: now };
      return;
    }
    const d = this.drag;
    if (!d.moved && dist(p, d.start) > CONFIG.deadzone) {
      d.moved = true;
      d.last = p;
      d.t = now;
      events.push({ type: "name", text: "Rotate" });
      return;
    }
    if (!d.moved) return;
    const dx = p[0] - d.last[0], dy = p[1] - d.last[1];
    const dt = Math.max((now - d.t) / 1000, 1e-3);
    d.vx = 0.6 * d.vx + 0.4 * (dx / dt);
    d.vy = 0.6 * d.vy + 0.4 * (dy / dt);
    d.last = p;
    d.t = now;
    if (dx || dy) events.push({ type: "rotate", dx, dy });
  }

  private endDrag(events: GestureEvent[]) {
    if (this.drag?.moved) events.push({ type: "rotateEnd", vx: this.drag.vx, vy: this.drag.vy });
    this.drag = null;
    this.filters[0].reset();
  }

  private twoHands(views: HandView[], now: number, events: GestureEvent[]) {
    if (!views.every((v) => v.pinching)) {
      this.zoomDist = null;
      this.zoomFilter.reset();
      return;
    }
    const a = this.pinchPoint(views[0]), b = this.pinchPoint(views[1]);
    // normalised by palm size so it works near or far from the webcam
    const palm = (views[0].palm + views[1].palm) / 2;
    const d = this.zoomFilter.filter(Math.hypot((a[0] - b[0]) * this.aspect, a[1] - b[1]) / palm, now);
    if (this.zoomDist === null) {
      this.zoomDist = d;
      events.push({ type: "name", text: "Zoom" });
      return;
    }
    const f = d / this.zoomDist;
    this.zoomDist = d;
    if (Math.abs(f - 1) > 1e-3) events.push({ type: "zoom", factor: f });
  }
}
