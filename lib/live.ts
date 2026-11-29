// Server side of "Live" talk mode (Gemini Live API, native audio model).
//
// How it works:
//   1. The browser asks /api/live/token for a session. We create a short-lived, ONE-USE token and LOCK
//      Guru's instructions, voice and tools inside it. The browser can't change them, and your real
//      API key never leaves the server.
//   2. The browser then streams the microphone straight to Google and plays the voice that comes back.
//   3. When the model wants a tool (calculator, NCERT search) the browser asks /api/live/tool,
//      which checks a signed key and runs it here on the server.

import { createHmac, timingSafeEqual } from "node:crypto";
import { TUTOR_SYSTEM_PROMPT, VOICE_INSTRUCTIONS } from "./prompts";
import { boardInstruction, type BoardId } from "./boards";
import { languageInstruction, type LanguageId } from "./languages";
import { DEFAULT_VOICE, isVoiceId, type VoiceId } from "./voices";
import { PYTHON_TOOL } from "./tools/python";

export const LIVE_MODEL = process.env.GEMINI_LIVE_MODEL || "gemini-2.5-flash-native-audio-latest";
// Default voice if the student has not picked one (set GEMINI_LIVE_VOICE to change it).
const DEFAULT_LIVE_VOICE: VoiceId = isVoiceId(process.env.GEMINI_LIVE_VOICE) ? process.env.GEMINI_LIVE_VOICE : DEFAULT_VOICE;
// How Guru should sound. Change with GURU_ACCENT. (Tested: a short, strong instruction at the START of the
// prompt works; a weak sentence at the end of the long tutor prompt was ignored and gave an American accent.)
const ACCENT =
  process.env.GURU_ACCENT ||
  "Speak with a distinct, natural Indian English accent, as a teacher from Hyderabad, Telangana would: Indian vowel sounds, " +
  "retroflex t and d sounds, clear syllable-timed rhythm and Indian intonation. Never use an American or British accent.";

const SESSION_MINUTES = 15; // the audio-only Live session limit is about 15 minutes

export const NCERT_TOOL = {
  name: "ncert_search",
  description:
    "Look up NCERT textbook excerpts. Use it when the student asks what NCERT says, or for a precise syllabus definition or fact.",
};

const LIVE_RULES =
  " You are in a live, one-on-one voice conversation with a single student. Behave like a real, friendly teacher: understand what the student means " +
  "and answer in your own words, never reciting textbook sentences or reading lists. Keep turns short (two to four sentences), then pause or ask one " +
  "short question so the student can reply, and happily stop and adapt if they interrupt. The student's words come from speech recognition and may " +
  "contain mistakes, so work out what they most likely meant from context (for example 'escape velocity of events' probably means 'of Earth'); only if " +
  "it is truly unclear, ask a quick question to check. Never read out dollar signs, backslashes or LaTeX; say formulas in words. " +
  "Only help with Physics, Chemistry, Botany, Zoology and Maths for Class 11-12 and NEET (greetings and study-planning questions are fine). " +
  "For anything else, politely say in the student's language that you can only help with studies, and invite a study question. " +
  "Use the run_python tool for numerical calculations and say the result with units. " +
  "Use the ncert_search tool when asked about NCERT content. Do not mention tools to the student. ";

function systemPrompt(board: BoardId, language: LanguageId): string {
  return (
    "VOICE AND ACCENT: " + ACCENT + " " +
    TUTOR_SYSTEM_PROMPT + languageInstruction(language) + boardInstruction(board) + VOICE_INSTRUCTIONS + LIVE_RULES +
    " Remember: keep the Indian English accent in every sentence."
  );
}

// The locked session configuration (a "BidiGenerateContentSetup" message).
function buildSetup(board: BoardId, language: LanguageId, voice: VoiceId) {
  return {
    model: `models/${LIVE_MODEL}`,
    generationConfig: {
      responseModalities: ["AUDIO"],
      speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: voice } } },
    },
    systemInstruction: { parts: [{ text: systemPrompt(board, language) }] },
    inputAudioTranscription: {}, // text of what the student said (shown in the chat)
    outputAudioTranscription: {}, // text of what Guru said
    tools: [
      {
        functionDeclarations: [
          {
            name: PYTHON_TOOL.name,
            description: PYTHON_TOOL.description,
            parameters: { type: "OBJECT", properties: { code: { type: "STRING", description: "Python code to run" } }, required: ["code"] },
          },
          {
            name: NCERT_TOOL.name,
            description: NCERT_TOOL.description,
            parameters: { type: "OBJECT", properties: { query: { type: "STRING", description: "What to look up" } }, required: ["query"] },
          },
        ],
      },
    ],
  };
}

export class LiveTokenError extends Error {
  constructor(message: string, public status: number) {
    super(message);
  }
}

// Creates the one-use token. `name` is what the browser uses in place of an API key.
export async function mintLiveToken(board: BoardId, language: LanguageId, voice: VoiceId = DEFAULT_LIVE_VOICE): Promise<string> {
  const res = await fetch("https://generativelanguage.googleapis.com/v1beta/auth_tokens", {
    method: "POST",
    headers: { "x-goog-api-key": process.env.GEMINI_API_KEY ?? "", "Content-Type": "application/json" },
    body: JSON.stringify({
      uses: 1,
      expireTime: new Date(Date.now() + SESSION_MINUTES * 60 * 1000).toISOString(),
      newSessionExpireTime: new Date(Date.now() + 60 * 1000).toISOString(),
      bidiGenerateContentSetup: buildSetup(board, language, voice), // no fieldMask = the browser's own setup is ignored
    }),
    signal: AbortSignal.timeout(10000),
  });
  if (!res.ok) {
    console.error("[live] token request failed: HTTP", res.status);
    throw new LiveTokenError(res.status === 429 ? "Live voice quota is used up for now." : "Live voice is unavailable right now.", res.status);
  }
  const name = (await res.json()).name;
  if (!name) throw new LiveTokenError("Live voice is unavailable right now.", 502);
  return name;
}

// ---- signed key so only a real, recent Live session can call /api/live/tool ----
const secret = () => process.env.LIVE_TOOL_SECRET || process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.GEMINI_API_KEY || "dev-secret";
const sign = (exp: string) => createHmac("sha256", secret()).update(exp).digest("hex");

export function makeToolKey(): string {
  const exp = String(Date.now() + (SESSION_MINUTES + 2) * 60 * 1000);
  return `${exp}.${sign(exp)}`;
}

export function verifyToolKey(key: unknown): boolean {
  if (typeof key !== "string") return false;
  const [exp, sig] = key.split(".");
  if (!exp || !sig || Number(exp) < Date.now()) return false;
  const good = Buffer.from(sign(exp));
  const given = Buffer.from(sig);
  return good.length === given.length && timingSafeEqual(good, given);
}
