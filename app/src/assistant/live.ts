import { execute, liveDeclarations, type AppActions, type CallResult } from "./commands";

const DEBUG = new URLSearchParams(location.search).has("voiceDebug");
const WS = "wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContentConstrained";

// Mic -> 16 kHz mono PCM16 chunks of 100 ms, plus the RMS level for the glow.
const WORKLET = `
class Pcm16 extends AudioWorkletProcessor {
  constructor() { super(); this.buf = new Int16Array(1600); this.n = 0; this.sq = 0; }
  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (ch) for (let i = 0; i < ch.length; i++) {
      const s = Math.max(-1, Math.min(1, ch[i]));
      this.sq += s * s;
      this.buf[this.n++] = s < 0 ? s * 0x8000 : s * 0x7fff;
      if (this.n === this.buf.length) {
        this.port.postMessage({ pcm: this.buf.slice(0), rms: Math.sqrt(this.sq / this.n) });
        this.n = 0; this.sq = 0;
      }
    }
    return true;
  }
}
registerProcessor("pcm16", Pcm16);
`;

function b64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

export interface LiveEvents {
  onState: (s: "idle" | "connecting" | "listening" | "thinking" | "speaking" | "error", detail?: string) => void;
  onLevel: (rms: number) => void;
  onUserText: (text: string) => void;
  onModelText: (text: string) => void;
  onAction: (r: CallResult) => void;
  onTurnEnd: () => void;
}

/**
 * Push-to-talk voice session with the Gemini Live API (PRD F12).
 * Automatic voice detection is off: the app sends activityStart/activityEnd
 * while the talk key is held. Tool calls run the same commands as typed text.
 */
export class LiveVoice {
  private ws: WebSocket | null = null;
  private ready: Promise<void> | null = null;
  private mic: { ctx: AudioContext; stream: MediaStream; node: AudioWorkletNode } | null = null;
  private out: AudioContext | null = null;
  private playing: AudioBufferSourceNode[] = [];
  private nextTime = 0;
  private talking = false; // activityStart sent, audio streaming
  private wantTalk = false; // talk key held (audio is buffered until the session is ready)
  private pending: Uint8Array[] = [];
  private preroll: Uint8Array[] = []; // last ~300 ms before the key press
  private userText = "";
  private modelText = "";

  constructor(
    private app: AppActions,
    private system: () => string,
    private ev: LiveEvents,
  ) {}

  get connected() {
    return this.ws?.readyState === WebSocket.OPEN;
  }

  /** Open the mic early when permission was granted before (no prompt), so the first press is instant. */
  async warmUp() {
    try {
      const st = await navigator.permissions.query({ name: "microphone" as PermissionName });
      if (st.state === "granted") await this.ensureMic();
    } catch {
      /* permissions API not available: open on first press */
    }
  }

  /** Mic permission and audio graph (once). */
  private async ensureMic() {
    if (this.mic) return;
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });
    const ctx = new AudioContext({ sampleRate: 16000 });
    await ctx.audioWorklet.addModule(URL.createObjectURL(new Blob([WORKLET], { type: "text/javascript" })));
    const src = ctx.createMediaStreamSource(stream);
    const node = new AudioWorkletNode(ctx, "pcm16");
    node.port.onmessage = (e: MessageEvent<{ pcm: Int16Array; rms: number }>) => {
      const bytes = new Uint8Array(e.data.pcm.buffer);
      if (DEBUG && ++this.chunks % 10 === 1) console.info("live mic", this.chunks, { talking: this.talking, want: this.wantTalk, pending: this.pending.length, rms: e.data.rms.toFixed(3) });
      this.ev.onLevel(this.wantTalk || this.talking ? e.data.rms : 0);
      if (this.talking) this.sendAudio(bytes);
      else if (this.wantTalk) this.pending.push(bytes);
      else {
        this.preroll.push(bytes);
        if (this.preroll.length > 3) this.preroll.shift();
      }
    };
    src.connect(node);
    // the graph is only rendered when it reaches the destination: route it through a muted gain
    const mute = ctx.createGain();
    mute.gain.value = 0;
    node.connect(mute).connect(ctx.destination);
    this.mic = { ctx, stream, node };
  }

  private connect(): Promise<void> {
    if (this.connected && this.ready) return this.ready;
    this.ready = (async () => {
      const r = await fetch("/api/live-token", { method: "POST" });
      const tok = await r.json();
      if (!r.ok || !tok.token) throw new Error(tok.error ?? "no Live token");
      const ws = new WebSocket(`${WS}?access_token=${encodeURIComponent(tok.token)}`);
      this.ws = ws;
      await new Promise<void>((resolve, reject) => {
        ws.onopen = () => ws.send(JSON.stringify({
          setup: {
            model: `models/${tok.model}`,
            generationConfig: { responseModalities: ["AUDIO"] },
            systemInstruction: { parts: [{ text: this.system() }] },
            tools: [{ functionDeclarations: liveDeclarations(this.app.structures) }],
            realtimeInputConfig: { automaticActivityDetection: { disabled: true } },
            inputAudioTranscription: {},
            outputAudioTranscription: {},
          },
        }));
        ws.onmessage = async (e) => {
          const m = JSON.parse(typeof e.data === "string" ? e.data : await (e.data as Blob).text());
          if (m.setupComplete) {
            ws.onmessage = (ev2) => void this.onMessage(ev2);
            resolve();
          } else if (m.error) reject(new Error(m.error.message ?? "Live setup failed"));
        };
        ws.onerror = () => reject(new Error("Live connection failed"));
        ws.onclose = (ev) => {
          if (DEBUG) console.info("live closed", ev.code, ev.reason);
          reject(new Error(`Live connection closed (${ev.code}${ev.reason ? `: ${ev.reason}` : ""})`));
          if (this.ws === ws) {
            this.ws = null;
            this.ready = null;
          }
        };
      });
    })();
    this.ready.catch(() => (this.ready = null));
    return this.ready;
  }

  /** Close the session (e.g. a new case was loaded: the system instruction changes). */
  reset() {
    this.ws?.close(1000);
    this.ws = null;
    this.ready = null;
  }

  /**
   * Talk key pressed. Speech is buffered from this moment, so the user can
   * talk while the session connects (the first connection takes ~1-2 s).
   */
  async startTalking() {
    if (this.wantTalk) return;
    this.wantTalk = true;
    this.stopPlayback(); // barge-in
    this.userText = "";
    this.modelText = "";
    this.pending = this.preroll;
    this.preroll = [];
    try {
      await this.ensureMic();
      if (this.mic!.ctx.state === "suspended") await this.mic!.ctx.resume();
      this.ev.onState("listening");
      await this.connect();
    } catch (err) {
      this.wantTalk = false;
      this.pending = [];
      this.ev.onState("error", (err as Error).message);
      return;
    }
    this.send({ realtimeInput: { activityStart: {} } });
    for (const p of this.pending) this.sendAudio(p);
    this.pending = [];
    this.talking = true;
    if (!this.wantTalk) this.finish(); // key released while connecting
  }

  stopTalking() {
    if (!this.wantTalk) return;
    this.wantTalk = false;
    if (this.talking) this.finish();
  }

  private finish() {
    this.talking = false;
    this.ev.onLevel(0);
    this.send({ realtimeInput: { activityEnd: {} } });
    this.ev.onState("thinking");
  }

  /** Typed text through the same Live session (spoken answer). */
  async sendText(text: string) {
    this.ev.onState("connecting");
    await this.connect();
    this.userText = text;
    this.modelText = "";
    this.send({ realtimeInput: { text } });
    this.ev.onState("thinking");
  }

  private sent = 0;
  private chunks = 0;
  private send(msg: unknown) {
    if (DEBUG && this.sent++ % 20 === 0) console.info("live ->", JSON.stringify(msg).slice(0, 120), "#", this.sent);
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(msg));
  }

  private sendAudio(bytes: Uint8Array) {
    this.send({ realtimeInput: { audio: { data: b64(bytes), mimeType: "audio/pcm;rate=16000" } } });
  }

  private async onMessage(e: MessageEvent) {
    const m = JSON.parse(typeof e.data === "string" ? e.data : await (e.data as Blob).text());
    if (DEBUG) console.info("live <-", Object.keys(m).join(","), JSON.stringify(m).replace(/"data":"[^"]{40,}"/g, '"data":"…"').slice(0, 300));
    if (m.toolCall) {
      const responses = [];
      for (const fc of m.toolCall.functionCalls ?? []) {
        const r = await execute(this.app, { name: fc.name, args: fc.args ?? {} });
        this.ev.onAction(r);
        responses.push({
          id: fc.id, name: fc.name,
          response: r.ok ? { result: r.data ?? { done: true, summary: r.label } } : { error: r.error ?? r.label },
        });
      }
      this.send({ toolResponse: { functionResponses: responses } });
    }
    const sc = m.serverContent;
    if (!sc) return;
    if (sc.inputTranscription?.text) {
      this.userText += sc.inputTranscription.text;
      this.ev.onUserText(this.userText.trim());
    }
    if (sc.outputTranscription?.text) {
      this.modelText += sc.outputTranscription.text;
      this.ev.onModelText(this.modelText.trim());
    }
    for (const p of sc.modelTurn?.parts ?? []) {
      if (p.inlineData?.data) this.play(p.inlineData.data);
    }
    if (sc.interrupted) this.stopPlayback();
    if (sc.turnComplete) {
      this.ev.onTurnEnd();
      if (!this.playing.length) this.ev.onState("idle");
    }
  }

  // ---- 24 kHz PCM playback, chunks queued back to back ------------------------
  private play(data: string) {
    this.out ??= new AudioContext({ sampleRate: 24000 });
    const raw = atob(data);
    const n = raw.length >> 1;
    const buf = this.out.createBuffer(1, n, 24000);
    const ch = buf.getChannelData(0);
    for (let i = 0; i < n; i++) {
      const v = raw.charCodeAt(2 * i) | (raw.charCodeAt(2 * i + 1) << 8);
      ch[i] = (v >= 0x8000 ? v - 0x10000 : v) / 0x8000;
    }
    const src = this.out.createBufferSource();
    src.buffer = buf;
    src.connect(this.out.destination);
    const t = Math.max(this.out.currentTime + 0.03, this.nextTime);
    src.start(t);
    this.nextTime = t + buf.duration;
    this.playing.push(src);
    this.ev.onState("speaking");
    src.onended = () => {
      this.playing = this.playing.filter((x) => x !== src);
      if (!this.playing.length && !this.talking) this.ev.onState("idle");
    };
  }

  private stopPlayback() {
    for (const s of this.playing) {
      try { s.stop(); } catch { /* already stopped */ }
    }
    this.playing = [];
    this.nextTime = 0;
  }
}
