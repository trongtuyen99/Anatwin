import { cpSync, createReadStream, existsSync, statSync } from "node:fs";
import { join, normalize, resolve } from "node:path";
import { defineConfig, type Plugin } from "vite";
import { geminiMiddleware } from "./server/gemini";

// Case Packages are built offline into ../cases (git-ignored).
// Dev: served at /cases/*. Build: copied into dist/cases so the demo runs offline.
const HERE = import.meta.dirname;
const CASES_DIR = resolve(HERE, "../cases");
const BUNDLED_CASES = ["crlm-ct-1001"];

// MediaPipe tasks-vision WASM, served from node_modules so the demo needs no CDN.
const MEDIAPIPE_WASM = resolve(HERE, "node_modules/@mediapipe/tasks-vision/wasm");

function serveDir(prefix: string, dir: string): Plugin["configureServer"] {
  return (server) => {
    server.middlewares.use(prefix, (req, res, next) => {
      const rel = normalize(decodeURIComponent((req.url ?? "/").split("?")[0]));
      const file = join(dir, rel);
      if (!file.startsWith(dir) || !existsSync(file) || !statSync(file).isFile()) return next();
      const type = file.endsWith(".json") ? "application/json"
        : file.endsWith(".wasm") ? "application/wasm"
        : file.endsWith(".js") ? "text/javascript" : "application/octet-stream";
      res.setHeader("Content-Type", type);
      res.setHeader("Content-Length", String(statSync(file).size));
      createReadStream(file).pipe(res);
    });
  };
}

function mediapipeWasm(): Plugin {
  return {
    name: "anatwin-mediapipe-wasm",
    configureServer: serveDir("/mediapipe/wasm", MEDIAPIPE_WASM),
    closeBundle() {
      cpSync(MEDIAPIPE_WASM, resolve(HERE, "dist/mediapipe/wasm"), { recursive: true });
    },
  };
}

// Gemini proxy (F9, F12): the key is read from ../.env on the server side only.
function geminiApi(): Plugin {
  const mw = geminiMiddleware(resolve(HERE, "../.env"));
  return {
    name: "anatwin-gemini-api",
    configureServer: (server) => void server.middlewares.use(mw),
    configurePreviewServer: (server) => void server.middlewares.use(mw),
  };
}

function casePackages(): Plugin {
  return {
    name: "anatwin-case-packages",
    // .gz bytes are served as-is: the app decompresses them itself
    configureServer: serveDir("/cases", CASES_DIR),
    closeBundle() {
      for (const c of BUNDLED_CASES) {
        const src = join(CASES_DIR, c);
        if (existsSync(src)) cpSync(src, resolve(HERE, "dist/cases", c), { recursive: true });
      }
    },
  };
}

export default defineConfig({
  plugins: [geminiApi(), casePackages(), mediapipeWasm()],
  worker: { format: "es" },
});
