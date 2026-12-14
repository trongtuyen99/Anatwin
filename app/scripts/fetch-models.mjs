// Download the MediaPipe gesture model into public/models (Apache-2.0, Google).
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const MODELS = [
  {
    file: "gesture_recognizer.task",
    url: "https://storage.googleapis.com/mediapipe-models/gesture_recognizer/gesture_recognizer/float16/latest/gesture_recognizer.task",
    sha256: "97952348cf6a6a4915c2ea1496b4b37ebabc50cbbf80571435643c455f2b0482",
  },
];

const dir = resolve(import.meta.dirname, "../public/models");
mkdirSync(dir, { recursive: true });
for (const m of MODELS) {
  const out = resolve(dir, m.file);
  const sha = (b) => createHash("sha256").update(b).digest("hex");
  if (existsSync(out) && sha(readFileSync(out)) === m.sha256) {
    console.log(`${m.file}: up to date`);
    continue;
  }
  const r = await fetch(m.url);
  if (!r.ok) throw new Error(`${m.url}: HTTP ${r.status}`);
  const buf = Buffer.from(await r.arrayBuffer());
  if (sha(buf) !== m.sha256) {
    console.warn(`${m.file}: checksum differs from the pinned one (the "latest" model may have changed)`);
  }
  writeFileSync(out, buf);
  console.log(`${m.file}: ${buf.length} bytes`);
}
