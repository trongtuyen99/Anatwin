import type { EngineOut } from "./engine";

// MediaPipe hand topology (21 landmarks)
const BONES: [number, number][] = [
  [0, 1], [1, 2], [2, 3], [3, 4], [0, 5], [5, 6], [6, 7], [7, 8], [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16], [13, 17], [0, 17], [17, 18], [18, 19], [19, 20],
];
const CYAN = "34, 211, 238";

/**
 * 2D overlay on top of the 3D view: neon hands, pinch flashes, hold ring and
 * edge warnings (PRD F11 visual feedback). Drawn in screen space for this spike.
 */
export class HandOverlay {
  readonly canvas = document.createElement("canvas");
  private ctx: CanvasRenderingContext2D;
  private flash = new Map<number, number>(); // slot -> time pinch started
  private wasPinch = [false, false];
  private activation = -1; // time of last state change, for the wake-up pulse

  constructor(parent: HTMLElement) {
    this.canvas.className = "hand-overlay";
    parent.appendChild(this.canvas);
    this.ctx = this.canvas.getContext("2d")!;
  }

  pulse() {
    this.activation = performance.now();
  }

  clear() {
    const { width, height } = this.canvas;
    this.ctx.clearRect(0, 0, width, height);
  }

  draw(o: EngineOut) {
    const dpr = Math.min(window.devicePixelRatio, 2);
    const W = this.canvas.clientWidth, H = this.canvas.clientHeight;
    if (this.canvas.width !== Math.round(W * dpr) || this.canvas.height !== Math.round(H * dpr)) {
      this.canvas.width = Math.round(W * dpr);
      this.canvas.height = Math.round(H * dpr);
    }
    const c = this.ctx;
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.clearRect(0, 0, W, H);
    const now = performance.now();
    const alpha = o.active ? 0.95 : 0.4;
    // map the camera image onto the central 80% of the view
    const sx = (x: number) => W * (0.1 + 0.8 * x);
    const sy = (y: number) => H * (0.1 + 0.8 * y);

    o.hands.forEach((h, slot) => {
      c.lineCap = "round";
      c.shadowColor = `rgba(${CYAN}, 0.9)`;
      c.shadowBlur = 14;
      c.strokeStyle = `rgba(${CYAN}, ${alpha})`;
      c.lineWidth = 3;
      c.beginPath();
      for (const [a, b] of BONES) {
        c.moveTo(sx(h.pts[a][0]), sy(h.pts[a][1]));
        c.lineTo(sx(h.pts[b][0]), sy(h.pts[b][1]));
      }
      c.stroke();
      c.fillStyle = `rgba(230, 250, 255, ${alpha})`;
      for (const p of h.pts) {
        c.beginPath();
        c.arc(sx(p[0]), sy(p[1]), 2.5, 0, Math.PI * 2);
        c.fill();
      }
      // pinch: flash where thumb and index tips meet
      if (h.pinching && !this.wasPinch[slot]) this.flash.set(slot, now);
      this.wasPinch[slot] = h.pinching;
      if (h.pinching) {
        const px = (sx(h.pts[4][0]) + sx(h.pts[8][0])) / 2, py = (sy(h.pts[4][1]) + sy(h.pts[8][1])) / 2;
        const t = (now - (this.flash.get(slot) ?? now)) / 300;
        c.fillStyle = `rgba(255, 255, 255, ${Math.max(0.35, 1 - t)})`;
        c.beginPath();
        c.arc(px, py, 6 + Math.max(0, 1 - t) * 10, 0, Math.PI * 2);
        c.fill();
      }
    });
    c.shadowBlur = 0;

    // G0 hold progress ring between the two fists
    if (o.hold !== null && o.hands.length === 2) {
      const a = o.hands[0].pts[9], b = o.hands[1].pts[9];
      const x = sx((a[0] + b[0]) / 2), y = sy((a[1] + b[1]) / 2);
      c.lineWidth = 4;
      c.strokeStyle = `rgba(${CYAN}, 0.25)`;
      c.beginPath();
      c.arc(x, y, 34, 0, Math.PI * 2);
      c.stroke();
      c.strokeStyle = `rgba(${CYAN}, 1)`;
      c.shadowColor = `rgba(${CYAN}, 1)`;
      c.shadowBlur = 16;
      c.beginPath();
      c.arc(x, y, 34, -Math.PI / 2, -Math.PI / 2 + o.hold * Math.PI * 2);
      c.stroke();
      c.shadowBlur = 0;
    }

    // wake-up pulse after G0
    const pt = (now - this.activation) / 700;
    if (pt >= 0 && pt < 1) {
      c.strokeStyle = `rgba(${CYAN}, ${1 - pt})`;
      c.lineWidth = 6 * (1 - pt);
      c.strokeRect(4, 4, W - 8, H - 8);
    }

    // a hand near the camera edge lights that screen edge
    const g = (x0: number, y0: number, x1: number, y1: number) => {
      const grad = c.createLinearGradient(x0, y0, x1, y1);
      grad.addColorStop(0, `rgba(245, 158, 11, 0.5)`);
      grad.addColorStop(1, "rgba(245, 158, 11, 0)");
      return grad;
    };
    const E = 60;
    if (o.edges.left) { c.fillStyle = g(0, 0, E, 0); c.fillRect(0, 0, E, H); }
    if (o.edges.right) { c.fillStyle = g(W, 0, W - E, 0); c.fillRect(W - E, 0, E, H); }
    if (o.edges.top) { c.fillStyle = g(0, 0, 0, E); c.fillRect(0, 0, W, E); }
    if (o.edges.bottom) { c.fillStyle = g(0, H, 0, H - E); c.fillRect(0, H - E, W, E); }
  }
}
