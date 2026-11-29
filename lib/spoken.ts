// Turns a WRITTEN answer into what a friendly teacher would SAY out loud, one on one.
// The model must understand the content and explain it in its own words, not read it word for word.
// Used by the 🔊 Listen button and "Voice on". (Live talk mode already speaks naturally by itself.)

import { GoogleGenerativeAI } from "@google/generative-ai";
import Groq from "groq-sdk";
import { GEMINI_MODELS, GROQ_MODEL, geminiAvailable, noteGeminiFailure } from "./llm";

const SPOKEN_PROMPT =
  "You turn a written study answer into what a friendly Indian teacher would SAY out loud to one student, in a one-on-one chat. " +
  "First understand the content, then explain it in your own words: do NOT read the text word for word. " +
  "Rules: 60 to 120 words. Use the same language and script as the written answer (Telugu stays Telugu, Hindi stays Hindi, English stays English), " +
  "keeping key English science terms. Speak in natural, warm sentences like a real person talking: no lists, no headings, no markdown, " +
  "no symbols, no LaTeX. Say numbers and formulas in words (for example 'v equals root of two g R'). " +
  "Keep every fact exactly correct and add nothing new. Finish with one short, friendly question that invites the student to continue, " +
  "in the same language. Output only the words to be spoken.";

async function viaGroq(text: string): Promise<string> {
  const res = await new Groq({ apiKey: process.env.GROQ_API_KEY ?? "" }).chat.completions.create({
    model: GROQ_MODEL,
    max_tokens: 1500, // reasoning models spend some of these tokens thinking
    reasoning_effort: "low",
    temperature: 0.4,
    messages: [
      { role: "system", content: SPOKEN_PROMPT },
      { role: "user", content: text },
    ],
  });
  return res.choices[0]?.message?.content ?? "";
}

async function viaGemini(text: string): Promise<string> {
  let lastError: unknown = new Error("no Gemini model available");
  for (const modelName of GEMINI_MODELS) {
    if (!geminiAvailable(modelName)) continue;
    try {
      const model = new GoogleGenerativeAI(process.env.GEMINI_API_KEY ?? "").getGenerativeModel({
        model: modelName,
        systemInstruction: SPOKEN_PROMPT,
        generationConfig: { maxOutputTokens: 1500, temperature: 0.4 },
      });
      return (await model.generateContent(text)).response.text();
    } catch (err) {
      noteGeminiFailure(modelName, err);
      lastError = err;
    }
  }
  throw lastError;
}

// Returns the spoken version, or "" if it could not be made (the caller then reads the cleaned text).
export async function toSpokenScript(written: string): Promise<string> {
  const input = written.slice(0, 3500);
  for (const run of [viaGroq, viaGemini]) {
    try {
      const out = (await run(input)).trim();
      if (out.length > 20) return out.slice(0, 1200);
    } catch (err) {
      console.error("[spoken] failed:", err instanceof Error ? err.message.slice(0, 140) : err);
    }
  }
  return "";
}
