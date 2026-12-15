// Small Gemini proxy for the dev and preview servers (F9, F12).
// The API key stays on the laptop: the browser calls /api/*, never Google directly
// with the key. Live voice sessions get a single-use ephemeral token instead.
import { existsSync, readFileSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";

const BASE = "https://generativelanguage.googleapis.com/v1beta";
export const TEXT_MODEL = process.env.ANATWIN_TEXT_MODEL ?? "gemini-4-hydrogen";
export const LIVE_MODEL = process.env.ANATWIN_LIVE_MODEL ?? "gemini-4-live";
const MAX_BODY = 1_000_000;

/** GEMINI_API_KEY from the environment, else from a .env file (KEY=value or KEY = value). */
export function loadKey(envFile: string): string | null {
  if (process.env.GEMINI_API_KEY) return process.env.GEMINI_API_KEY;
  if (!existsSync(envFile)) return null;
  for (const line of readFileSync(envFile, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*(?:export\s+)?GEMINI_API_KEY\s*=\s*(.*?)\s*$/);
    if (m) return m[1].replace(/^(["'])(.*)\1$/, "$2") || null;
  }
  return null;
}

async function readJson(req: IncomingMessage): Promise<unknown> {
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const c of req) {
    size += (c as Buffer).length;
    if (size > MAX_BODY) throw new Error("request too large");
    chunks.push(c as Buffer);
  }
  return chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : {};
}

function send(res: ServerResponse, status: number, body: unknown) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json");
  res.setHeader("Cache-Control", "no-store");
  res.end(JSON.stringify(body));
}

/** One generateContent call with the text model. Callers pass contents/tools/system instruction. */
export async function generate(key: string, body: Record<string, unknown>) {
  for (let attempt = 0; ; attempt++) {
    const r = await fetch(`${BASE}/models/${TEXT_MODEL}:generateContent`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify(body),
    });
    // the model is sometimes briefly overloaded: retry twice, quickly (users are waiting)
    if ((r.status === 429 || r.status === 503) && attempt < 2) {
      await new Promise((res) => setTimeout(res, 800 * (attempt + 1)));
      continue;
    }
    return { status: r.status, data: await r.json() };
  }
}

/** Single-use token for one Live session: 1 minute to connect, 30 minutes of use. */
export async function liveToken(key: string) {
  const now = Date.now();
  const r = await fetch(`${BASE}/auth_tokens`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-goog-api-key": key },
    body: JSON.stringify({
      uses: 1,
      expireTime: new Date(now + 30 * 60_000).toISOString(),
      newSessionExpireTime: new Date(now + 60_000).toISOString(),
    }),
  });
  const data = (await r.json()) as { name?: string; error?: { message?: string } };
  if (!r.ok || !data.name) throw new Error(data.error?.message ?? `token request failed (${r.status})`);
  return data.name;
}

/** Connect-style middleware for Vite's dev and preview servers. */
export function geminiMiddleware(envFile: string) {
  return async (req: IncomingMessage, res: ServerResponse, next: () => void) => {
    const url = (req.url ?? "").split("?")[0];
    if (!url.startsWith("/api/")) return next();
    const key = loadKey(envFile);
    try {
      if (url === "/api/status" && req.method === "GET") {
        return send(res, 200, { gemini: !!key, textModel: TEXT_MODEL, liveModel: LIVE_MODEL });
      }
      if (!key) return send(res, 503, { error: "GEMINI_API_KEY is not set (environment or .env)" });
      if (url === "/api/generate" && req.method === "POST") {
        const body = (await readJson(req)) as Record<string, unknown>;
        // only the request fields the app uses are forwarded
        const allowed = ["contents", "systemInstruction", "tools", "toolConfig", "generationConfig"];
        const clean = Object.fromEntries(Object.entries(body).filter(([k]) => allowed.includes(k)));
        const { status, data } = await generate(key, clean);
        return send(res, status, data);
      }
      if (url === "/api/live-token" && req.method === "POST") {
        return send(res, 200, { token: await liveToken(key), model: LIVE_MODEL });
      }
      return send(res, 404, { error: "unknown endpoint" });
    } catch (err) {
      return send(res, 500, { error: (err as Error).message });
    }
  };
}
