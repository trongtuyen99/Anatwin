import type { HandOut, WorkerIn, WorkerOut } from "./hand.worker";

const WASM_BASE = new URL("mediapipe/wasm", document.baseURI).href;
const MODEL_URL = new URL("models/gesture_recognizer.task", document.baseURI).href;
const RES = Number(new URLSearchParams(location.search).get("handRes")) || 960;

export interface TrackerStats {
  delegate: string;
  cameraFps: number;
  inferFps: number;
  inferMs: number;
  /** frame capture -> result back on the main thread */
  pipelineMs: number;
  width: number;
  height: number;
}

/**
 * Webcam -> ImageBitmap -> worker. One frame in flight at a time, so a slow
 * model drops frames instead of building a queue (latency stays bounded).
 */
export class HandTracker {
  readonly video = document.createElement("video");
  private worker: Worker | null = null;
  private stream: MediaStream | null = null;
  private busy = false;
  private running = false;
  private camFrames = 0;
  private results = 0;
  private t0 = performance.now();
  stats: TrackerStats = { delegate: "-", cameraFps: 0, inferFps: 0, inferMs: 0, pipelineMs: 0, width: 0, height: 0 };
  onHands: (hands: HandOut[], capturedAt: number) => void = () => {};

  async start(): Promise<void> {
    this.stream = await navigator.mediaDevices.getUserMedia({
      // 960x540 is plenty for hands at 0.6-1.5 m and keeps frame copies cheap; ?handRes=1280 for 720p
      video: { width: { ideal: RES }, height: { ideal: Math.round((RES * 9) / 16) }, frameRate: { ideal: 30 }, facingMode: "user" },
      audio: false,
    });
    this.video.srcObject = this.stream;
    this.video.muted = true;
    this.video.playsInline = true;
    await this.video.play();
    this.stats.width = this.video.videoWidth;
    this.stats.height = this.video.videoHeight;

    this.worker = new Worker(new URL("./hand.worker.ts", import.meta.url), { type: "module" });
    await new Promise<void>((res, rej) => {
      this.worker!.onmessage = (e: MessageEvent<WorkerOut>) => {
        const m = e.data;
        if (m.type === "ready") {
          this.stats.delegate = m.delegate;
          res();
        } else if (m.type === "error") rej(new Error(m.message));
        else this.handle(m);
      };
      // ?handDelegate=GPU tries the GPU delegate (default is CPU)
      const d = new URLSearchParams(location.search).get("handDelegate");
      const delegate = d === "CPU" || d === "GPU" ? d : undefined;
      this.worker!.postMessage({ type: "init", wasmBase: WASM_BASE, modelUrl: MODEL_URL, delegate } satisfies WorkerIn);
    });
    this.running = true;
    this.loop();
  }

  stop() {
    this.running = false;
    this.worker?.terminate();
    this.worker = null;
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    this.busy = false;
  }

  private loop = () => {
    if (!this.running) return;
    const next = () => {
      if ("requestVideoFrameCallback" in this.video) this.video.requestVideoFrameCallback(this.loop);
      else requestAnimationFrame(this.loop);
    };
    this.camFrames++;
    if (!this.busy && this.video.readyState >= 2) {
      this.busy = true;
      const capturedAt = performance.now();
      const ts = Math.round(capturedAt);
      createImageBitmap(this.video).then((bitmap) => {
        if (!this.worker) return bitmap.close();
        this.worker.postMessage({ type: "frame", bitmap, ts, capturedAt } satisfies WorkerIn, [bitmap]);
      }, () => (this.busy = false));
    }
    this.tick();
    next();
  };

  private handle(m: Extract<WorkerOut, { type: "result" }>) {
    this.busy = false;
    this.results++;
    const now = performance.now();
    this.stats.inferMs = 0.8 * this.stats.inferMs + 0.2 * m.inferMs;
    this.stats.pipelineMs = 0.8 * this.stats.pipelineMs + 0.2 * (now - m.capturedAt);
    this.onHands(m.hands, m.capturedAt);
  }

  private tick() {
    const now = performance.now();
    if (now - this.t0 < 1000) return;
    const s = (now - this.t0) / 1000;
    this.stats.cameraFps = this.camFrames / s;
    this.stats.inferFps = this.results / s;
    this.camFrames = this.results = 0;
    this.t0 = now;
  }
}
