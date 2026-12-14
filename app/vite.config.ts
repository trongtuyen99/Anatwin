import { cpSync, createReadStream, existsSync, statSync } from "node:fs";
import { join, normalize, resolve } from "node:path";
import { defineConfig, type Plugin } from "vite";

// Case Packages are built offline into ../cases (git-ignored).
// Dev: served at /cases/*. Build: copied into dist/cases so the demo runs offline.
const HERE = import.meta.dirname;
const CASES_DIR = resolve(HERE, "../cases");
const BUNDLED_CASES = ["crlm-ct-1001"];

function casePackages(): Plugin {
  return {
    name: "anatwin-case-packages",
    configureServer(server) {
      server.middlewares.use("/cases", (req, res, next) => {
        const rel = normalize(decodeURIComponent((req.url ?? "/").split("?")[0]));
        const file = join(CASES_DIR, rel);
        if (!file.startsWith(CASES_DIR) || !existsSync(file) || !statSync(file).isFile()) return next();
        // Serve .gz bytes as-is: the app decompresses them itself.
        res.setHeader("Content-Type", file.endsWith(".json") ? "application/json" : "application/octet-stream");
        res.setHeader("Content-Length", String(statSync(file).size));
        createReadStream(file).pipe(res);
      });
    },
    closeBundle() {
      for (const c of BUNDLED_CASES) {
        const src = join(CASES_DIR, c);
        if (existsSync(src)) cpSync(src, resolve(HERE, "dist/cases", c), { recursive: true });
      }
    },
  };
}

export default defineConfig({
  plugins: [casePackages()],
  worker: { format: "es" },
});
