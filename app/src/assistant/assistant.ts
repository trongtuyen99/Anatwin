import { declarations, execute, type AppActions, type Call, type CallResult } from "./commands";
import { parseCommands, structureIndex } from "./patterns";
import { answerText, matchQa, type QaItem } from "./qa";

export type Source = "prepared" | "commands" | "ai";

export interface Reply {
  /** what was understood / sent */
  heard: string;
  actions: CallResult[];
  answer: string | null;
  source: Source;
  ms: number;
}

interface Part {
  text?: string;
  functionCall?: { name: string; args?: Record<string, unknown>; id?: string };
  functionResponse?: { name: string; response: Record<string, unknown>; id?: string };
  thoughtSignature?: string;
  thought?: boolean;
}
interface Content { role: "user" | "model"; parts: Part[] }

const MAX_ROUNDS = 4;

/** Templated answers for report commands handled without the LLM. */
function localAnswer(r: CallResult, call: Call): string | null {
  const d = r.data;
  if (!r.ok || !d) return null;
  if (call.name === "report_remnant") {
    const cur = d.current_cut as Record<string, number> | undefined;
    const plan = d.actual_plan as Record<string, number> | undefined;
    if (cur) return `With the current virtual cut, ${cur.remnant_percent} % of the liver remains (${cur.functional_percent} % with intact blood flow).`;
    if (plan) return `In the actual surgical plan, about ${plan.remnant_percent} % of the liver remains (${plan.kept_ml} ml).`;
  }
  if (call.name === "report_distance") return `${d.from} and ${d.to} are ${d.distance_mm} mm apart at their closest point.`;
  return null;
}

/**
 * Text pipeline: prepared Q&A, then fixed command patterns, then Gemini with
 * function calling. The same functions are used by every path.
 */
export class Assistant {
  private history: Content[] = [];
  private index: ReturnType<typeof structureIndex>;
  geminiAvailable = false;

  constructor(
    private app: AppActions,
    private qa: QaItem[],
    private system: () => string,
  ) {
    this.index = structureIndex(app.structures);
    fetch("/api/status").then((r) => r.json()).then((s) => (this.geminiAvailable = !!s.gemini)).catch(() => {});
  }

  /**
   * `ai: "none"` returns null instead of calling Gemini, so the caller can
   * send the text to the Live session instead (faster, spoken answer).
   */
  async handle(text: string, onAction: (r: CallResult) => void = () => {}, ai: "text" | "none" = "text"): Promise<Reply | null> {
    const t0 = performance.now();
    const heard = text.trim();
    // 1. prepared answer
    const hit = matchQa(heard, this.qa, 0.6);
    if (hit) {
      const actions: CallResult[] = [];
      if (hit.item.focus) actions.push(await execute(this.app, { name: "focus_structure", args: { structure: hit.item.focus } }));
      for (const h of hit.item.highlight ?? []) {
        if (h === "plannedRemnant") {
          this.app.showPlannedRemnant(true);
          actions.push({ ok: true, label: "Planned remnant → shown" });
        } else actions.push(await execute(this.app, { name: "highlight_structure", args: { structure: h } }));
      }
      actions.forEach(onAction);
      return this.remember(heard, { heard, actions, answer: answerText(hit.item), source: "prepared", ms: performance.now() - t0 });
    }
    // 2. fixed command patterns
    const calls = parseCommands(heard, this.app.structures, this.index);
    if (calls) {
      const actions: CallResult[] = [];
      let answer: string | null = null;
      for (const c of calls) {
        const r = await execute(this.app, c);
        actions.push(r);
        onAction(r);
        answer = localAnswer(r, c) ?? answer;
      }
      if (!actions.every((a) => a.ok)) answer = actions.filter((a) => !a.ok).map((a) => a.label).join(". ");
      return this.remember(heard, { heard, actions, answer, source: "commands", ms: performance.now() - t0 });
    }
    // 3. Gemini
    if (ai === "none") return null;
    if (!this.geminiAvailable) {
      return { heard, actions: [], answer: "Sorry, I did not understand that, and the AI assistant is not available (no Gemini key).", source: "commands", ms: performance.now() - t0 };
    }
    return this.remember(heard, await this.gemini(heard, onAction, t0));
  }

  private async gemini(text: string, onAction: (r: CallResult) => void, t0: number): Promise<Reply> {
    const contents: Content[] = [...this.history, { role: "user", parts: [{ text }] }];
    const actions: CallResult[] = [];
    const tools = [{ functionDeclarations: declarations(this.app.structures) }];
    for (let round = 0; round < MAX_ROUNDS; round++) {
      const res = await fetch("/api/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: this.system() }] },
          contents,
          tools,
          generationConfig: { thinkingConfig: { thinkingLevel: "low" } },
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error?.message ?? data?.error ?? `Gemini error ${res.status}`);
      const content: Content | undefined = data.candidates?.[0]?.content;
      if (!content?.parts?.length) return { heard: text, actions, answer: "Sorry, I have no answer for that.", source: "ai", ms: performance.now() - t0 };
      // keep the model turn unchanged (thought signatures must be sent back)
      contents.push({ role: "model", parts: content.parts });
      const fcs = content.parts.filter((p) => p.functionCall);
      if (!fcs.length) {
        const answer = content.parts.filter((p) => p.text && !p.thought).map((p) => p.text).join("").trim();
        return { heard: text, actions, answer: answer || null, source: "ai", ms: performance.now() - t0 };
      }
      const responses: Part[] = [];
      for (const p of fcs) {
        const fc = p.functionCall!;
        const r = await execute(this.app, { name: fc.name, args: fc.args ?? {} });
        actions.push(r);
        onAction(r);
        responses.push({
          functionResponse: {
            name: fc.name, id: fc.id,
            response: r.ok ? { result: r.data ?? { done: true, summary: r.label } } : { error: r.error ?? r.label },
          },
        });
      }
      contents.push({ role: "user", parts: responses });
    }
    return { heard: text, actions, answer: null, source: "ai", ms: performance.now() - t0 };
  }

  /** Keep a short text-only history so follow-ups ("and the portal vein?") work. */
  private remember(text: string, reply: Reply): Reply {
    const summary = [reply.actions.map((a) => a.label).join("; "), reply.answer].filter(Boolean).join(" ");
    this.history.push({ role: "user", parts: [{ text }] }, { role: "model", parts: [{ text: summary || "Done." }] });
    this.history = this.history.slice(-8);
    return reply;
  }
}
