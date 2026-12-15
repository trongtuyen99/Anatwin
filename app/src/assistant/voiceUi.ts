import { h } from "../ui/dom";
import { Assistant, type Reply } from "./assistant";
import type { AppActions, CallResult } from "./commands";
import { LiveVoice } from "./live";

type SpeechRec = {
  lang: string; interimResults: boolean; continuous: boolean;
  onresult: (e: { results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void;
  onend: () => void; onerror: (e: { error: string }) => void;
  start(): void; stop(): void;
};

const FADE_MS = 12_000;

/**
 * Voice and text bar (F9, F12): hold Space or the mic button to talk (Gemini
 * Live, Web Speech as fallback), or type. Shows what was heard, the actions
 * taken and the answer with its source.
 */
export class VoiceBar {
  readonly el: HTMLElement;
  private input: HTMLInputElement;
  private mic: HTMLButtonElement;
  private status: HTMLElement;
  private heardEl: HTMLElement;
  private actionsEl: HTMLElement;
  private answerEl: HTMLElement;
  private sourceEl: HTMLElement;
  private log: HTMLElement;
  private assistant: Assistant | null = null;
  private live: LiveVoice | null = null;
  private rec: SpeechRec | null = null;
  private fadeTimer = 0;
  private holding = false;
  private mode: "live" | "webspeech" | "none" = "none";

  constructor(root: HTMLElement) {
    this.input = h("input.voice-input", {
      type: "text", placeholder: "Type a command or a question…  (hold Space to talk)",
      onkeydown: (e: Event) => {
        const k = e as KeyboardEvent;
        if (k.key === "Enter" && this.input.value.trim()) {
          void this.typed(this.input.value);
          this.input.value = "";
        }
        if (k.key === "Escape") this.input.blur();
        k.stopPropagation(); // typing must not trigger app shortcuts
      },
    });
    this.mic = h("button.mic", { title: "Hold to talk (Space)" });
    this.mic.innerHTML = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/></svg>';
    this.mic.addEventListener("pointerdown", () => void this.down());
    this.mic.addEventListener("pointerup", () => this.up());
    this.mic.addEventListener("pointerleave", () => this.up());
    this.status = h("span.voice-status.mono");
    this.heardEl = h("div.voice-heard");
    this.actionsEl = h("div.voice-actions");
    this.answerEl = h("div.voice-answer");
    this.sourceEl = h("span.voice-source");
    this.log = h("div.voice-log", { hidden: true }, this.heardEl, this.actionsEl, h("div", {}, this.answerEl, this.sourceEl));
    this.el = h("div.voice-bar", { hidden: true }, this.log, h("div.voice-row", {}, this.mic, this.input, this.status));
    root.append(this.el);

    window.addEventListener("keydown", (e) => {
      if (e.code !== "Space" || e.repeat || this.mode === "none" || this.el.hidden) return;
      const tag = (e.target as HTMLElement).tagName;
      if (tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA" || tag === "BUTTON") return;
      e.preventDefault();
      void this.down();
    });
    window.addEventListener("keyup", (e) => {
      if (e.code === "Space") this.up();
    });
  }

  /** Bind to a newly loaded case. */
  async bind(app: AppActions, assistant: Assistant, system: () => string) {
    this.live?.reset();
    this.assistant = assistant;
    this.el.hidden = false;
    const status = await fetch("/api/status").then((r) => r.json()).catch(() => ({ gemini: false }));
    const want = new URLSearchParams(location.search).get("voice");
    const SR = (window as unknown as { SpeechRecognition?: new () => SpeechRec; webkitSpeechRecognition?: new () => SpeechRec });
    const webSpeech = SR.SpeechRecognition ?? SR.webkitSpeechRecognition;
    if (status.gemini && want !== "webspeech") {
      this.mode = "live";
      this.live = new LiveVoice(app, system, {
        onState: (s, d) => this.setStatus(s, d),
        onLevel: (v) => this.mic.style.setProperty("--level", String(Math.min(1, v * 6))),
        onUserText: (t) => this.show({ heard: t }),
        onModelText: (t) => this.show({ answer: t, source: "AI-generated · voice" }),
        onAction: (r) => this.addAction(r),
        onTurnEnd: () => this.armFade(),
      });
      void this.live.warmUp();
    } else if (webSpeech) {
      this.mode = "webspeech";
      this.rec = new webSpeech();
      this.rec.lang = "en-US";
      this.rec.interimResults = true;
      this.rec.continuous = true;
    } else this.mode = "none";
    this.mic.disabled = this.mode === "none";
    this.setStatus("idle");
  }

  private setStatus(s: string, detail?: string) {
    const text: Record<string, string> = {
      idle: this.mode === "live" ? "Gemini Live" : this.mode === "webspeech" ? "Web Speech" : "no voice input",
      connecting: "Connecting…", listening: "Listening…", thinking: "Thinking…", speaking: "Speaking…",
      error: `Voice error: ${detail ?? ""}`,
    };
    this.status.textContent = text[s] ?? s;
    this.status.className = `voice-status mono ${s}`;
    this.mic.classList.toggle("on", s === "listening");
  }

  private clear() {
    this.heardEl.textContent = "";
    this.actionsEl.replaceChildren();
    this.answerEl.textContent = "";
    this.sourceEl.textContent = "";
  }

  private show(p: { heard?: string; answer?: string | null; source?: string }) {
    clearTimeout(this.fadeTimer);
    this.log.hidden = false;
    this.log.classList.remove("fade");
    if (p.heard != null) this.heardEl.textContent = `“${p.heard}”`;
    if (p.answer !== undefined) this.answerEl.textContent = p.answer ?? "";
    if (p.source !== undefined) this.sourceEl.textContent = p.source;
  }

  private addAction(r: CallResult) {
    this.log.hidden = false;
    this.actionsEl.append(h(`span.chip${r.ok ? "" : ".bad"}`, {}, r.label));
  }

  private armFade() {
    clearTimeout(this.fadeTimer);
    this.fadeTimer = window.setTimeout(() => this.log.classList.add("fade"), FADE_MS);
  }

  /** Typed input: text pipeline (prepared answers, patterns, Gemini). */
  async typed(text: string) {
    if (!this.assistant) return;
    this.clear();
    this.show({ heard: text, answer: "…", source: "" });
    try {
      const live = this.mode === "live" ? this.live : null;
      const r = await this.assistant.handle(text, (a) => this.addAction(a), live ? "none" : "text");
      if (r) this.render(r);
      else {
        // not a prepared answer or a fixed command: ask the Live session (spoken answer)
        this.show({ answer: "…", source: "" });
        await live!.sendText(text);
      }
    } catch (err) {
      this.show({ answer: `Assistant error: ${(err as Error).message}`, source: "" });
    }
    this.armFade();
  }

  private render(r: Reply) {
    const src = r.source === "prepared" ? "Prepared answer" : r.source === "ai" ? "AI-generated" : "Command";
    this.show({ heard: r.heard, answer: r.answer ?? "", source: `${src} · ${(r.ms / 1000).toFixed(1)} s` });
  }

  private async down() {
    if (this.holding || this.mode === "none") return;
    this.holding = true;
    this.clear();
    if (this.mode === "live") return this.live!.startTalking();
    // Web Speech fallback: recognise, then run the text pipeline
    let final = "";
    this.rec!.onresult = (e) => {
      final = Array.from(e.results).map((x) => x[0].transcript).join(" ");
      this.show({ heard: final });
    };
    this.rec!.onerror = (e) => this.setStatus("error", e.error);
    this.rec!.onend = () => {
      this.setStatus("idle");
      if (final.trim()) void this.typed(final);
    };
    this.rec!.start();
    this.setStatus("listening");
  }

  private up() {
    if (!this.holding) return;
    this.holding = false;
    if (this.mode === "live") this.live!.stopTalking();
    else this.rec?.stop();
  }
}
