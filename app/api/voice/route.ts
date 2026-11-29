// POST /api/voice  (multipart form: audio=<file>, language=<optional code like "te", "hi", "ta"; omit to auto-detect>)
// Speech-to-text with Groq Whisper. Returns JSON { text }. The student reviews the text
// in the input box and sends it as a normal chat message.

import Groq from "groq-sdk";
import { getUserId } from "@/lib/supabase/server";
import { checkRateLimit } from "@/lib/rateLimit";
import { WHISPER_CODES } from "@/lib/languages";

const MAX_BYTES = 2 * 1024 * 1024; // ~1-2 minutes of compressed phone audio
const VOICE_MODEL = process.env.GROQ_WHISPER_MODEL || "whisper-large-v3-turbo";
// Whisper sometimes "hears" these phrases in silence or noise. We never want them as a student's question.
// (We also don't give Whisper a vocabulary hint: on silence it just echoes the hint back.)
const SILENCE_PHRASES = /^\W*(thank you|thanks|thanks for watching|you|bye)\W*$|www\.|\.com|subscribe/i;

function json(body: object, status = 200) {
  return Response.json(body, { status });
}

export async function POST(req: Request) {
  // Separate counter from chat so voice doesn't eat the daily message limit (40 clips/hour).
  const who = (await getUserId(req)) ?? req.headers.get("x-forwarded-for")?.split(",")[0].trim() ?? "unknown";
  if (!checkRateLimit(`voice:${who}`, 40).ok) {
    return json({ error: "Too many voice messages. Please type, or try again later." }, 429);
  }

  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return json({ error: "Invalid request." }, 400);
  }
  const audio = form.get("audio");
  if (!(audio instanceof File) || audio.size === 0) return json({ error: "No audio received." }, 400);
  if (audio.size > MAX_BYTES) return json({ error: "Recording too long. Keep it under a minute." }, 400);

  const lang = String(form.get("language") ?? "");
  try {
    const groq = new Groq({ apiKey: process.env.GROQ_API_KEY ?? "" });
    const result = await groq.audio.transcriptions.create({
      file: audio,
      model: VOICE_MODEL,
      response_format: "verbose_json", // includes a "no speech" score per segment
      temperature: 0,
      ...(WHISPER_CODES.includes(lang) ? { language: lang } : {}), // otherwise auto-detect
    });
    // Whisper invents words on silence/noise. If it says every segment is probably not speech, ignore it.
    const segments = (result as { segments?: { no_speech_prob?: number }[] }).segments ?? [];
    const silent = segments.length > 0 && segments.every((s) => (s.no_speech_prob ?? 0) > 0.6);
    const text = result.text.trim();
    if (silent || !text || SILENCE_PHRASES.test(text)) return json({ error: "I couldn't hear anything. Please try again, closer to the mic." }, 422);
    return json({ text });
  } catch (err) {
    console.error("[voice] transcription failed:", err instanceof Error ? err.message : err);
    return json({ error: "Couldn't understand the audio. Please try again or type." }, 502);
  }
}
