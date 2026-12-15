# How do I add push-to-talk voice control to a web app with Gemini Live, without exposing the API key?

**Short answer:** keep the key on a tiny local server that only mints single-use ephemeral tokens. The browser opens the Live WebSocket with the token, disables automatic voice detection, and sends `activityStart` / `activityEnd` while a key is held. Declare your app's actions as functions with `behavior: "BLOCKING"`, run them when a `toolCall` arrives, and send the results back. The model then speaks one short answer.

Code: [`app/src/assistant/live.ts`](../app/src/assistant/live.ts), [`app/server/gemini.ts`](../app/server/gemini.ts), commands in [`commands.ts`](../app/src/assistant/commands.ts).

![Voice bar with heard text, actions and answer](assets/assistant.jpg)

## Architecture

```mermaid
sequenceDiagram
  participant B as Browser
  participant S as Local server (holds key)
  participant G as Gemini Live
  B->>S: POST /api/live-token
  S->>G: auth_tokens (uses: 1, 1 min to connect, 30 min to use)
  S-->>B: token
  B->>G: WebSocket ?access_token=… + setup (tools, system prompt, VAD off)
  Note over B: Space held
  B->>G: activityStart, 16 kHz PCM chunks
  Note over B: Space released
  B->>G: activityEnd
  G-->>B: inputTranscription, toolCall
  B->>B: run the app command
  B->>G: toolResponse
  G-->>B: 24 kHz audio + outputTranscription
```

## Not every sentence needs the LLM

Each utterance goes through three tiers, cheapest first:

1. **Prepared answers.** `qa.json` entries matched by word overlap. Instant, offline.
2. **Fixed patterns.** "Hide the ribs and focus on the hepatic veins" → `toggle_layer(bone, false)`, `focus_structure(hepatic_veins)`. Offline. If any part of a sentence is not understood, the whole sentence goes to tier 3, so a half-understood command never runs half.
3. **Gemini.** Live for speech; typed text also goes through the open Live session when there is one.

All three call the same 17 functions, so behaviour does not depend on which tier answered.

## Measured latency

| Step | Time |
|---|---|
| Live session ready (token + WebSocket + setup) | ~1.3 s, once |
| Tool call after the end of speech | ~0.4 s |
| Spoken answer finished | ~4 s |
| `generateContent` with tools, one round | 3–6 s |

A question that needs data ("how far is the tumor from the portal vein?") takes two `generateContent` rounds: call the function, then answer. That is 6–12 s, which is why typed questions also prefer the Live session.

## Pitfalls

- **The AudioWorklet does nothing unless the graph reaches the destination.** Route the mic node through a `GainNode` with gain 0 into `ctx.destination`.
- **Users start talking before the socket is open.** Buffer audio from the moment the key goes down and flush it after `activityStart`. Also open the mic early when permission was already granted (`navigator.permissions.query`), so the first press does not wait for `getUserMedia`.
- **Non-blocking tools made the model answer twice**: once right away, once after the tool result. Declaring every function `BLOCKING` fixed it.
- **Send the model's turn back unchanged** in the text path (`generateContent`): the `functionCall` parts carry thought signatures that the next request needs.
- **Use enums for ids.** Function parameters such as `structure` are enums of the case's structure ids, so the model cannot invent a name the app does not know.
- **The models are sometimes overloaded (HTTP 503).** Retry with a short backoff.

## Try it

Put `GEMINI_API_KEY = …` in `.env` at the repo root, `cd app && npm run dev`, open the demo case and hold Space. Without a key, the fixed patterns and prepared answers still work and Chrome's Web Speech API is used for recognition. `?voiceDebug` logs every Live message.
