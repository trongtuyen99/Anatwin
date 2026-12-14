/// <reference lib="webworker" />
// MediaPipe Gesture Recognizer off the render thread (PRD F11). It returns both
// the 21 landmarks per hand and the canned gesture labels, so no separate
// Hand Landmarker is needed.
import { FilesetResolver, GestureRecognizer } from "@mediapipe/tasks-vision";

export interface HandOut {
  /** 21 x (x, y, z), x/y normalised to the camera image (not mirrored) */
  lm: number[];
  handedness: string;
  gesture: string;
  gestureScore: number;
}

export type WorkerIn =
  | { type: "init"; wasmBase: string; modelUrl: string; delegate?: "GPU" | "CPU" }
  | { type: "frame"; bitmap: ImageBitmap; ts: number; capturedAt: number };

export type WorkerOut =
  | { type: "ready"; delegate: "GPU" | "CPU" }
  | { type: "error"; message: string }
  | { type: "result"; ts: number; capturedAt: number; inferMs: number; hands: HandOut[] };

let recognizer: GestureRecognizer | null = null;
let lastTs = -1;

async function init(m: Extract<WorkerIn, { type: "init" }>) {
  const fileset = await FilesetResolver.forVisionTasks(m.wasmBase, true);
  const model = new Uint8Array(await (await fetch(m.modelUrl)).arrayBuffer());
  const opts = (delegate: "GPU" | "CPU") => ({
    baseOptions: { modelAssetBuffer: model, delegate },
    runningMode: "VIDEO" as const,
    numHands: 2,
    minHandDetectionConfidence: 0.6,
    minHandPresenceConfidence: 0.6,
    minTrackingConfidence: 0.5,
  });
  // Default CPU (XNNPACK): it does not compete with the 3D view for the GPU.
  if (m.delegate === "GPU") {
    try {
      recognizer = await GestureRecognizer.createFromOptions(fileset, opts("GPU"));
      post({ type: "ready", delegate: "GPU" });
      return;
    } catch {
      // fall through to CPU
    }
  }
  recognizer = await GestureRecognizer.createFromOptions(fileset, opts("CPU"));
  post({ type: "ready", delegate: "CPU" });
}

function post(m: WorkerOut) {
  self.postMessage(m);
}

function frame(m: Extract<WorkerIn, { type: "frame" }>) {
  if (!recognizer) {
    m.bitmap.close();
    return;
  }
  const ts = Math.max(m.ts, lastTs + 1); // timestamps must increase
  lastTs = ts;
  const t0 = performance.now();
  const r = recognizer.recognizeForVideo(m.bitmap, ts);
  const inferMs = performance.now() - t0;
  m.bitmap.close();
  const hands: HandOut[] = r.landmarks.map((lms, i) => ({
    lm: lms.flatMap((p) => [p.x, p.y, p.z]),
    handedness: r.handedness[i]?.[0]?.categoryName ?? "",
    gesture: r.gestures[i]?.[0]?.categoryName ?? "None",
    gestureScore: r.gestures[i]?.[0]?.score ?? 0,
  }));
  post({ type: "result", ts, capturedAt: m.capturedAt, inferMs, hands });
}

self.onmessage = (e: MessageEvent<WorkerIn>) => {
  const m = e.data;
  if (m.type === "init") init(m).catch((err) => post({ type: "error", message: String(err?.message ?? err) }));
  else frame(m);
};
