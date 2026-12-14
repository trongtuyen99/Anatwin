import type { Viewer } from "../scene/viewer";
import { h } from "../ui/dom";
import { GestureEngine, type EngineOut } from "./engine";
import { HandOverlay } from "./overlay";
import { HandTracker } from "./tracker";

const ROT_PER_WIDTH = Math.PI; // dragging across the whole camera image turns the model 180 degrees

/**
 * Hand control spike (PRD F11, guest gestures G0 / G1 / G2): webcam ->
 * MediaPipe worker -> gesture engine -> camera, with on-screen feedback and a
 * metrics readout for checking the 60 FPS / 100 ms targets on the demo laptop.
 */
export class HandControl {
  readonly panel: HTMLElement;
  private tracker = new HandTracker();
  private engine = new GestureEngine();
  private overlay: HandOverlay;
  private badge: HTMLElement;
  private nameFlash: HTMLElement;
  private metrics = h("div.metrics.mono");
  private preview: HTMLElement;
  private toggleBtn: HTMLButtonElement;
  private on = false;
  private last: EngineOut | null = null;
  private applyLatency = 0;
  private raw: { n: number; labels: string; palms: string } = { n: 0, labels: "", palms: "" };
  private timer = 0;

  constructor(private viewer: Viewer, root: HTMLElement) {
    this.overlay = new HandOverlay(root);
    this.badge = h("div.hand-badge", { hidden: true });
    this.nameFlash = h("div.gesture-name");
    this.preview = h("div.cam-preview", { hidden: true }, this.tracker.video);
    root.append(this.badge, this.nameFlash, this.preview);
    this.toggleBtn = h("button", { onclick: () => void this.toggle() }, "Enable hand control");
    const camCb = h("input", { type: "checkbox", onchange: () => (this.preview.hidden = !camCb.checked) });
    this.panel = h("div.hand-panel", {},
      h("h3", {}, "Hand control (beta)"),
      h("div.buttons", {}, this.toggleBtn),
      h("label.check", {}, camCb, "Show webcam"),
      h("div.hint", {}, "Two fists 1 s: start / stop · Pinch + drag: rotate · Two-hand pinch: zoom"),
      this.metrics,
    );
    this.tracker.onHands = (hands, capturedAt) => this.onHands(hands, capturedAt);
  }

  async toggle() {
    if (this.on) return this.stop();
    this.toggleBtn.disabled = true;
    this.toggleBtn.textContent = "Starting camera…";
    try {
      await this.tracker.start();
      this.engine.setAspect(this.tracker.stats.width / Math.max(1, this.tracker.stats.height));
      this.on = true;
      this.badge.hidden = false;
      this.setBadge(false);
      this.toggleBtn.textContent = "Disable hand control";
      this.timer = window.setInterval(() => this.showMetrics(), 500);
    } catch (err) {
      this.tracker.stop();
      this.toggleBtn.textContent = "Enable hand control";
      this.metrics.textContent = `Could not start: ${(err as Error).message}`;
    } finally {
      this.toggleBtn.disabled = false;
    }
  }

  private stop() {
    this.tracker.stop();
    this.on = false;
    this.engine.active = false;
    this.badge.hidden = true;
    this.overlay.clear();
    clearInterval(this.timer);
    this.toggleBtn.textContent = "Enable hand control";
  }

  private setBadge(active: boolean) {
    this.badge.textContent = active ? "● Controlling" : "Locked · make two fists to control";
    this.badge.classList.toggle("active", active);
  }

  private flash(text: string) {
    this.nameFlash.textContent = text;
    this.nameFlash.classList.remove("show");
    void this.nameFlash.offsetWidth; // restart the CSS animation
    this.nameFlash.classList.add("show");
  }

  private onHands(hands: Parameters<HandTracker["onHands"]>[0], capturedAt: number) {
    const out = this.engine.update(hands, performance.now());
    this.raw = {
      n: hands.length,
      labels: hands.map((x) => `${x.gesture} ${x.gestureScore.toFixed(2)}`).join(", "),
      palms: out.hands.map((v) => v.palm.toFixed(2)).join(", "),
    };
    for (const e of out.events) {
      switch (e.type) {
        case "state":
          this.setBadge(e.active);
          this.overlay.pulse();
          if (!e.active) this.viewer.setSpin(0, 0);
          break;
        case "rotate":
          this.viewer.setSpin(0, 0);
          this.viewer.orbitBy(-e.dx * ROT_PER_WIDTH, e.dy * ROT_PER_WIDTH * 0.75);
          break;
        case "rotateEnd": {
          const vmax = 3;
          const clamp = (v: number) => Math.max(-vmax, Math.min(vmax, v));
          this.viewer.setSpin(clamp(-e.vx * ROT_PER_WIDTH), clamp(e.vy * ROT_PER_WIDTH * 0.75));
          break;
        }
        case "zoom":
          this.viewer.zoomBy(e.factor);
          break;
        case "name":
          this.flash(e.text);
          break;
      }
    }
    this.overlay.draw(out);
    this.last = out;
    this.applyLatency = 0.8 * this.applyLatency + 0.2 * (performance.now() - capturedAt);
  }

  private showMetrics() {
    const s = this.tracker.stats;
    const hands = this.last?.hands.length ?? 0;
    this.metrics.textContent =
      `render ${this.viewer.fps.toFixed(0)} FPS · camera ${s.cameraFps.toFixed(0)} fps ${s.width}×${s.height}\n` +
      `model ${s.inferFps.toFixed(0)} fps · ${s.inferMs.toFixed(1)} ms (${s.delegate})\n` +
      `capture → applied ${this.applyLatency.toFixed(0)} ms\n` +
      `hands ${this.raw.n} detected, ${hands} used · ${this.raw.labels || "-"}`;
  }
}
