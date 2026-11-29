// Browser side of Live talk mode. Streams the microphone to Gemini Live and plays Guru's voice.
//
//   mic (any sample rate) --worklet--> 16 kHz PCM --WebSocket--> Gemini Live
//   Gemini Live --WebSocket--> 24 kHz PCM voice --> speakers   (+ text transcripts for the chat)
//
// The browser only ever holds a short-lived, one-use token from /api/live/token (never the API key).

import type { BoardId } from "./boards";
import type { LanguageId } from "./languages";
import type { VoiceId } from "./voices";

export type LiveState = "connecting" | "listening" | "thinking" | "speaking";

export type LiveHandlers = {
  onState: (state: LiveState) => void;
  onUserText: (delta: string) => void; // what the student said (text)
  onGuruText: (delta: string) => void; // what Guru said (text)
  onTurnEnd: () => void; // Guru finished answering
  onClose: (reason: string) => void; // session ended by itself (timeout, error, network)
  onLevel?: (level: number) => void; // 0..1 loudness of whoever is speaking now (makes the orb move with the voice)
};

const WS_URL =
  "wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContentConstrained";

// Runs inside the browser's audio thread: shrinks the mic audio to 16 kHz and sends 100 ms pieces.
const WORKLET_CODE = `
class Mic16k extends AudioWorkletProcessor {
  constructor() { super(); this.acc = 0; this.n = 0; this.t = 0; this.out = []; }
  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (!ch) return true;
    const ratio = sampleRate / 16000;
    for (let i = 0; i < ch.length; i++) {
      this.acc += ch[i]; this.n++; this.t += 1;
      if (this.t >= ratio) {
        this.t -= ratio;
        const v = Math.max(-1, Math.min(1, this.acc / this.n));
        this.out.push(Math.round(v * 32767));
        this.acc = 0; this.n = 0;
        if (this.out.length >= 1600) { this.port.postMessage(new Int16Array(this.out)); this.out = []; }
      }
    }
    return true;
  }
}
registerProcessor("mic16k", Mic16k);
`;

function toBase64(buffer: ArrayBufferLike): string {
  const bytes = new Uint8Array(buffer);
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

export class LiveTalk {
  private ws?: WebSocket;
  private micCtx?: AudioContext;
  private playCtx?: AudioContext;
  private stream?: MediaStream;
  private node?: AudioWorkletNode;
  private sources = new Set<AudioBufferSourceNode>();
  private nextTime = 0;
  private toolKey = "";
  private state: LiveState = "connecting";
  private ended = false; // we are shutting down
  private turnDone = true; // Guru's current turn has finished (more audio may still be playing)
  private thinkTimer?: ReturnType<typeof setTimeout>;
  private analyser?: AnalyserNode; // measures Guru's voice while it plays
  private levelTimer?: ReturnType<typeof setInterval>;
  private micLevel = 0; // latest loudness of the student's microphone
  private smooth = 0;

  constructor(private h: LiveHandlers) {}

  // Resolves when the session is ready and the mic is live. Rejects with a readable message if not.
  async start(opts: { board: BoardId; language: LanguageId; voice?: VoiceId; authToken?: string }): Promise<void> {
    if (!window.isSecureContext) {
      throw new Error(`Microphone is blocked on ${window.location.origin} (not secure). Use http://localhost:3000 or an https:// link.`);
    }
    if (!navigator.mediaDevices?.getUserMedia || typeof AudioWorkletNode === "undefined") {
      throw new Error("This browser can't do live voice.");
    }
    // Create audio engines right now, while we are still inside the student's tap (Safari needs this).
    this.playCtx = new AudioContext({ sampleRate: 24000 });
    this.micCtx = new AudioContext();
    void this.playCtx.resume();
    void this.micCtx.resume();
    this.analyser = this.playCtx.createAnalyser();
    this.analyser.fftSize = 512;
    this.analyser.connect(this.playCtx.destination);

    // 1. Get a one-use token from our server.
    const res = await fetch("/api/live/token", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(opts.authToken ? { Authorization: `Bearer ${opts.authToken}` } : {}) },
      body: JSON.stringify({ board: opts.board, language: opts.language, voice: opts.voice }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.token) {
      this.cleanup();
      throw new Error(data.error || `Live voice is unavailable (${res.status}).`);
    }
    this.toolKey = data.toolKey;

    // 2. Microphone.
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 },
      });
    } catch (e) {
      this.cleanup();
      const name = e instanceof DOMException ? e.name : "";
      throw new Error(
        name === "NotFoundError"
          ? "No microphone found."
          : name === "NotReadableError"
            ? "The microphone is being used by another app."
            : "Microphone permission was blocked. Click the 🔒 icon in the address bar and allow Microphone."
      );
    }

    // 3. Connect and wait until the session is ready.
    await new Promise<void>((resolve, reject) => {
      const ws = new WebSocket(`${WS_URL}?access_token=${encodeURIComponent(data.token)}`);
      this.ws = ws;
      let ready = false;
      ws.onopen = () => ws.send(JSON.stringify({ setup: { model: `models/${data.model}` } })); // real settings are locked in the token
      ws.onmessage = (ev) => {
        void this.onMessage(ev).then((isSetup) => {
          if (isSetup && !ready) {
            ready = true;
            resolve();
          }
        });
      };
      ws.onerror = () => {
        if (!ready) reject(new Error("Couldn't connect to live voice."));
      };
      ws.onclose = (e) => {
        if (!ready) reject(new Error(e.reason ? `Live voice refused: ${e.reason.slice(0, 120)}` : "Couldn't connect to live voice."));
        else if (!this.ended) this.finish(e.reason || "The live session ended.");
      };
    }).catch((err) => {
      this.cleanup();
      throw err;
    });

    // 4. Start sending the microphone.
    await this.micCtx.audioWorklet.addModule(URL.createObjectURL(new Blob([WORKLET_CODE], { type: "text/javascript" })));
    const source = this.micCtx.createMediaStreamSource(this.stream);
    this.node = new AudioWorkletNode(this.micCtx, "mic16k");
    this.node.port.onmessage = (e: MessageEvent<Int16Array>) => {
      let sum = 0;
      for (const v of e.data) sum += (v / 32768) ** 2;
      this.micLevel = Math.min(1, Math.sqrt(sum / e.data.length) * 7); // speech is quiet in raw numbers: scale it up
      if (this.ws?.readyState === WebSocket.OPEN) {
        this.ws.send(JSON.stringify({ realtimeInput: { audio: { data: toBase64(e.data.buffer), mimeType: "audio/pcm;rate=16000" } } }));
      }
    };
    source.connect(this.node); // (not connected to speakers, so no echo from our side)
    this.startLevelLoop();
    this.setState("listening");

    // Guru says hello first.
    this.ws?.send(JSON.stringify({ realtimeInput: { text: "Greet the student warmly in one short sentence and invite their question." } }));
  }

  stop() {
    this.ended = true;
    this.cleanup();
  }

  // ---------- incoming messages ----------
  private async onMessage(ev: MessageEvent): Promise<boolean> {
    const raw = typeof ev.data === "string" ? ev.data : await (ev.data as Blob).text();
    let msg;
    try {
      msg = JSON.parse(raw);
    } catch {
      return false;
    }
    if (msg.setupComplete) return true;

    if (msg.toolCall) void this.runTools(msg.toolCall.functionCalls ?? []);
    if (msg.goAway) this.finish("The live session is about to end.");

    const sc = msg.serverContent;
    if (!sc) return false;

    if (sc.interrupted) this.stopPlayback(); // the student talked over Guru
    if (sc.inputTranscription?.text) {
      this.h.onUserText(sc.inputTranscription.text);
      if (this.sources.size === 0) {
        this.setState("listening");
        clearTimeout(this.thinkTimer); // if nothing is spoken for a moment after they stop, show "thinking"
        this.thinkTimer = setTimeout(() => this.sources.size === 0 && this.setState("thinking"), 1200);
      }
    }
    for (const part of sc.modelTurn?.parts ?? []) {
      if (part.inlineData?.data) this.playChunk(part.inlineData.data);
    }
    if (sc.outputTranscription?.text) this.h.onGuruText(sc.outputTranscription.text);
    if (sc.turnComplete) {
      this.turnDone = true;
      this.h.onTurnEnd();
      if (this.sources.size === 0) this.setState("listening");
    }
    return false;
  }

  private async runTools(calls: { id: string; name: string; args: Record<string, unknown> }[]) {
    this.setState("thinking");
    const functionResponses = await Promise.all(
      calls.map(async (c) => {
        let result = "ERROR: tool failed";
        try {
          const r = await fetch("/api/live/tool", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ key: this.toolKey, name: c.name, args: c.args }),
          });
          result = (await r.json()).result ?? result;
        } catch {
          /* keep the error text: the model can apologise */
        }
        return { id: c.id, name: c.name, response: { result } };
      })
    );
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify({ toolResponse: { functionResponses } }));
  }

  // ---------- playback ----------
  private playChunk(b64: string) {
    const ctx = this.playCtx;
    if (!ctx) return;
    clearTimeout(this.thinkTimer);
    this.turnDone = false;
    const bin = atob(b64);
    const samples = bin.length >> 1;
    const buffer = ctx.createBuffer(1, samples, 24000);
    const out = buffer.getChannelData(0);
    for (let i = 0; i < samples; i++) {
      let v = (bin.charCodeAt(2 * i + 1) << 8) | bin.charCodeAt(2 * i); // little-endian 16-bit
      if (v >= 0x8000) v -= 0x10000;
      out[i] = v / 32768;
    }
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.connect(this.analyser ?? ctx.destination);
    if (this.nextTime < ctx.currentTime + 0.03) this.nextTime = ctx.currentTime + 0.06; // tiny buffer against clicks
    src.start(this.nextTime);
    this.nextTime += buffer.duration;
    this.sources.add(src);
    src.onended = () => {
      this.sources.delete(src);
      if (this.sources.size === 0 && this.turnDone && !this.ended) this.setState("listening");
    };
    this.setState("speaking");
  }

  private stopPlayback() {
    for (const s of this.sources) {
      s.onended = null;
      try {
        s.stop();
      } catch {
        /* already stopped */
      }
    }
    this.sources.clear();
    this.nextTime = 0;
    this.turnDone = true;
    this.setState("listening");
  }

  // ---------- orb movement ----------
  // About 15 times a second: loudness of Guru's voice while it speaks, otherwise of the student's microphone.
  private startLevelLoop() {
    const data = new Uint8Array(this.analyser?.fftSize ?? 512);
    this.levelTimer = setInterval(() => {
      let target = 0;
      if (this.sources.size > 0 && this.analyser) {
        this.analyser.getByteTimeDomainData(data);
        let sum = 0;
        for (const v of data) sum += ((v - 128) / 128) ** 2;
        target = Math.min(1, Math.sqrt(sum / data.length) * 4);
      } else {
        target = this.micLevel;
        this.micLevel *= 0.6; // fades out when the microphone goes quiet
      }
      this.smooth += (target - this.smooth) * 0.5; // ease it so the orb doesn't jitter
      this.h.onLevel?.(this.smooth);
    }, 66);
  }

  // ---------- housekeeping ----------
  private setState(s: LiveState) {
    if (this.ended || s === this.state) return;
    this.state = s;
    this.h.onState(s);
  }

  private finish(reason: string) {
    if (this.ended) return;
    this.ended = true;
    this.cleanup();
    this.h.onClose(reason);
  }

  private cleanup() {
    clearTimeout(this.thinkTimer);
    clearInterval(this.levelTimer);
    this.h.onLevel?.(0);
    try {
      this.ws?.close();
    } catch {
      /* ignore */
    }
    this.node?.disconnect();
    this.stream?.getTracks().forEach((t) => t.stop()); // mic light off
    for (const s of this.sources) {
      s.onended = null;
      try {
        s.stop();
      } catch {
        /* ignore */
      }
    }
    this.sources.clear();
    void this.micCtx?.close().catch(() => {});
    void this.playCtx?.close().catch(() => {});
  }
}
