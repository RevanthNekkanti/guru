// POST /api/tts  body: { text: string }  ->  audio/wav
// Text-to-speech with Gemini's TTS models: natural voice, and it reads Telugu, Hindi, Tamil, etc.
// The browser plays the audio. If this fails (busy / rate limited), the browser falls back
// to its built-in voice (see lib/speech.ts).

import { getUserId } from "@/lib/supabase/server";
import { checkRateLimit } from "@/lib/rateLimit";
import { DEFAULT_VOICE, isVoiceId } from "@/lib/voices";

const MAX_CHARS = 700; // the browser sends short pieces; this is only a safety cap
const DEFAULT_TTS_VOICE = isVoiceId(process.env.GEMINI_TTS_VOICE) ? process.env.GEMINI_TTS_VOICE : DEFAULT_VOICE;
// Tried in order. Override the first with GEMINI_TTS_MODEL.
const TTS_MODELS = [...new Set([process.env.GEMINI_TTS_MODEL || "gemini-3.8-flash-tts", "gemini-3.8-flash-lite-tts"])];

function error(message: string, status: number) {
  return Response.json({ error: message }, { status });
}

export async function POST(req: Request) {
  const who = (await getUserId(req)) ?? req.headers.get("x-forwarded-for")?.split(",")[0].trim() ?? "unknown";
  if (!checkRateLimit(`tts:${who}`, 150).ok) return error("Voice limit reached for this hour.", 429);

  let text = "";
  let voice: string = DEFAULT_TTS_VOICE;
  try {
    const body = await req.json();
    text = String(body.text ?? "").trim();
    if (isVoiceId(body.voice)) voice = body.voice;
  } catch {
    return error("Invalid request.", 400);
  }
  if (!text) return error("No text.", 400);
  text = text.slice(0, MAX_CHARS);

  for (const model of TTS_MODELS) {
    try {
      const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": process.env.GEMINI_API_KEY ?? "" },
        body: JSON.stringify({
          contents: [{ parts: [{ text }] }],
          generationConfig: {
            responseModalities: ["AUDIO"],
            speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: voice } } },
          },
        }),
        signal: AbortSignal.timeout(20000),
      });
      if (!res.ok) {
        console.error(`[tts] ${model} failed: HTTP ${res.status}`);
        continue; // try the next model
      }
      const part = (await res.json()).candidates?.[0]?.content?.parts?.[0]?.inlineData;
      if (!part?.data) continue;
      return new Response(Buffer.from(part.data, "base64"), {
        headers: { "Content-Type": part.mimeType || "audio/wav", "Cache-Control": "no-store" },
      });
    } catch (err) {
      console.error(`[tts] ${model} error:`, err instanceof Error ? err.message : err);
    }
  }
  return error("Voice is unavailable right now.", 502);
}
