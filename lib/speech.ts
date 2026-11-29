// Makes Guru talk. Browser-side only.
//   1. Clean the answer (remove Markdown, turn formulas into words).
//   2. Cut it into short pieces; ask /api/tts (Gemini voice) for each, fetching the next piece while one plays.
//   3. If the Gemini voice fails (busy, rate limited), fall back to the device's built-in voice.

import type { LanguageId } from "./languages";

const MAX_SPOKEN_CHARS = 1500; // long answers are cut: nobody wants a 5 minute monologue
const CHUNK_CHARS = 280;

export type SpeakHooks = {
  onStart?: () => void;
  onEnd?: (reason: "done" | "stopped") => void;
  onNotice?: (message: string) => void;
};

// ---------- Text clean-up ----------
const LATEX_WORDS: Record<string, string> = {
  times: "times", cdot: "times", approx: "approximately", pi: "pi", theta: "theta", alpha: "alpha", beta: "beta",
  gamma: "gamma", delta: "delta", Delta: "delta", lambda: "lambda", mu: "mu", omega: "omega", Omega: "omega",
  sigma: "sigma", rho: "rho", epsilon: "epsilon", infty: "infinity", leq: "less than or equal to",
  geq: "greater than or equal to", rightarrow: "gives", to: "to", pm: "plus or minus", circ: "degrees",
  ldots: "and so on", neq: "not equal to", propto: "proportional to",
};

function latexToWords(latex: string): string {
  return latex
    .replace(/\\(?:d|t)?frac\{([^{}]*)\}\{([^{}]*)\}/g, " $1 over $2 ")
    .replace(/\\sqrt\{([^{}]*)\}/g, " square root of $1 ")
    .replace(/\\(?:text|mathrm|mathbf|boxed)\{([^{}]*)\}/g, (_, t: string) => ` ${t.replace(/\//g, " per ")} `)
    .replace(/\^\{?2\}?/g, " squared ")
    .replace(/\^\{?3\}?/g, " cubed ")
    .replace(/\^\{([^{}]*)\}/g, " to the power $1 ")
    .replace(/\^(\w)/g, " to the power $1 ")
    .replace(/_\{?([^{}\s]*)\}?/g, " $1 ")
    .replace(/\\([a-zA-Z]+)/g, (_, w: string) => (LATEX_WORDS[w] ? ` ${LATEX_WORDS[w]} ` : " "))
    .replace(/=/g, " equals ")
    .replace(/\+/g, " plus ")
    .replace(/[−-]/g, " minus ")
    .replace(/\//g, " by ")
    .replace(/[{}\\]/g, " ");
}

export function cleanForSpeech(markdown: string): string {
  return markdown
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/\$\$([\s\S]*?)\$\$/g, (_, m: string) => ` ${latexToWords(m)} `)
    .replace(/\$([^$\n]+?)\$/g, (_, m: string) => ` ${latexToWords(m)} `)
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/`([^`\n]+)`/g, (_, code: string) => code.replace(/_/g, " ")) // `v_e` -> "v e"
    .replace(/^\s{0,3}#{1,6}\s*/gm, "")
    .replace(/^\s*[-*+]\s+/gm, "")
    .replace(/^\s*>\s?/gm, "")
    .replace(/^\s*(-{3,}|\*{3,}|_{3,})\s*$/gm, " ")
    .replace(/≈/g, " approximately ")
    .replace(/[*_`~#|]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function splitForSpeech(text: string): string[] {
  const sentences = text.split(/(?<=[.!?।॥])\s+/);
  const chunks: string[] = [];
  let current = "";
  for (const s of sentences) {
    if (current && (current + " " + s).length > CHUNK_CHARS) {
      chunks.push(current);
      current = s;
    } else {
      current = current ? `${current} ${s}` : s;
    }
    while (current.length > CHUNK_CHARS * 1.5) {
      // one very long sentence: cut at a space
      const cut = current.lastIndexOf(" ", CHUNK_CHARS);
      chunks.push(current.slice(0, cut > 0 ? cut : CHUNK_CHARS));
      current = current.slice(cut > 0 ? cut + 1 : CHUNK_CHARS);
    }
  }
  if (current.trim()) chunks.push(current);
  return chunks;
}

// ---------- Language ----------
const BCP47: Record<string, string> = {
  en: "en-IN", te: "te-IN", hi: "hi-IN", ta: "ta-IN", kn: "kn-IN", ml: "ml-IN", mr: "mr-IN", bn: "bn-IN", gu: "gu-IN", ur: "ur-IN",
};

export function detectLang(text: string, pref: LanguageId): string {
  if (pref !== "auto") return BCP47[pref] ?? "en-IN";
  if (/[ఀ-౿]/.test(text)) return "te-IN";
  if (/[ऀ-ॿ]/.test(text)) return "hi-IN";
  if (/[஀-௿]/.test(text)) return "ta-IN";
  if (/[ಀ-೿]/.test(text)) return "kn-IN";
  if (/[ഀ-ൿ]/.test(text)) return "ml-IN";
  if (/[ঀ-৿]/.test(text)) return "bn-IN";
  if (/[઀-૿]/.test(text)) return "gu-IN";
  if (/[؀-ۿ]/.test(text)) return "ur-IN";
  return "en-IN";
}

// ---------- Playback ----------
let audio: HTMLAudioElement | null = null;
let runId = 0; // bumped by stopSpeaking(); a running speak() notices and quits
let current: { hooks: SpeakHooks; release: (() => void) | null } | null = null;

// Browsers (especially iPhone Safari) only allow sound after a tap. Call this inside a tap/click
// handler once; afterwards we can play Guru's voice whenever an answer arrives.
export function unlockAudio() {
  if (typeof window === "undefined") return;
  if (!audio) audio = new Audio();
  audio.src = "data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=";
  audio.play().catch(() => {});
}

// Asks the server to rewrite a written answer as natural spoken words (not a word-for-word reading).
// Returns "" if that fails; the caller then reads the cleaned-up written text instead.
export async function fetchSpokenScript(text: string): Promise<string> {
  try {
    const res = await fetch("/api/speakable", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text }),
      signal: AbortSignal.timeout(20000),
    });
    return res.ok ? String((await res.json()).script ?? "") : "";
  } catch {
    return "";
  }
}

export function stopSpeaking() {
  runId++;
  audio?.pause();
  if (typeof speechSynthesis !== "undefined") speechSynthesis.cancel();
  current?.release?.();
  const c = current;
  current = null;
  c?.hooks.onEnd?.("stopped");
}

async function fetchVoice(text: string, voice?: string): Promise<Blob | null> {
  try {
    const res = await fetch("/api/tts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text, voice }),
      signal: AbortSignal.timeout(25000),
    });
    return res.ok ? await res.blob() : null;
  } catch {
    return null;
  }
}

function playBlob(blob: Blob): Promise<void> {
  return new Promise((resolve) => {
    if (!audio) audio = new Audio();
    const url = URL.createObjectURL(blob);
    const done = () => {
      URL.revokeObjectURL(url);
      if (current) current.release = null;
      resolve();
    };
    if (current) current.release = done;
    audio.onended = done;
    audio.onerror = done;
    audio.src = url;
    audio.play().catch(done);
  });
}

function pickVoice(lang: string): SpeechSynthesisVoice | undefined {
  const voices = speechSynthesis.getVoices();
  const l = lang.toLowerCase();
  const norm = (v: SpeechSynthesisVoice) => v.lang.replace("_", "-").toLowerCase();
  return (
    voices.find((v) => norm(v) === l) ?? voices.find((v) => norm(v).startsWith(l.split("-")[0]))
  );
}

// Device voice. Returns false when this device has no voice for the language.
function speakWithDevice(text: string, lang: string): Promise<boolean> {
  return new Promise((resolve) => {
    if (typeof speechSynthesis === "undefined") return resolve(false);
    const voice = pickVoice(lang);
    if (!voice && !lang.startsWith("en")) return resolve(false);
    const u = new SpeechSynthesisUtterance(text);
    u.lang = voice?.lang ?? lang;
    if (voice) u.voice = voice;
    u.rate = 1;
    const done = () => {
      if (current) current.release = null;
      resolve(true);
    };
    if (current) current.release = done;
    u.onend = done;
    u.onerror = done;
    speechSynthesis.speak(u);
  });
}

// Speak a Guru answer (Markdown). Resolves when finished or stopped.
export async function speak(markdown: string, pref: LanguageId, hooks: SpeakHooks = {}, voice?: string): Promise<void> {
  stopSpeaking();
  const id = runId;
  const cleaned = cleanForSpeech(markdown).slice(0, MAX_SPOKEN_CHARS);
  const chunks = splitForSpeech(cleaned);
  if (chunks.length === 0) return hooks.onEnd?.("done");

  const lang = detectLang(cleaned, pref);
  current = { hooks, release: null };
  hooks.onStart?.();

  let useGemini = true;
  let warned = false;
  let next: Promise<Blob | null> = fetchVoice(chunks[0], voice);

  for (let i = 0; i < chunks.length; i++) {
    let blob: Blob | null = null;
    if (useGemini) {
      blob = await next;
      if (i + 1 < chunks.length) next = fetchVoice(chunks[i + 1], voice); // get the next piece while this one plays
      if (!blob) useGemini = false;
    }
    if (id !== runId) return; // stopped while we were waiting

    if (blob) {
      await playBlob(blob);
    } else {
      if (!warned) {
        warned = true;
        hooks.onNotice?.("Using this device's voice (the Gemini voice is busy).");
      }
      const spoke = await speakWithDevice(chunks[i], lang);
      if (!spoke) {
        hooks.onNotice?.("This device has no voice for that language, so I can't read the answer aloud right now.");
        break;
      }
    }
    if (id !== runId) return;
  }
  if (id === runId) {
    current = null;
    hooks.onEnd?.("done");
  }
}
