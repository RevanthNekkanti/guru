// Cheap pre-check: is this message about studies? Uses a tiny prompt and few output tokens.
// It runs on Groq FIRST so that Gemini's small free daily quota is saved for real answers and voice.
// If Groq fails we try Gemini; if everything fails we "fail open" (allow the message) so a quota
// problem never blocks real students.

import { GoogleGenerativeAI } from "@google/generative-ai";
import Groq from "groq-sdk";
import { GUARDRAIL_PROMPT } from "./prompts";
import { GEMINI_MODELS, geminiAvailable, noteGeminiFailure } from "./llm";

const GROQ_GUARDRAIL_MODEL = process.env.GROQ_GUARDRAIL_MODEL || "openai/gpt-oss-20b";
// A small, fast Gemini model is plenty for a one-word answer (used only if Groq fails).
const GEMINI_GUARDRAIL_MODEL = process.env.GEMINI_GUARDRAIL_MODEL || "gemini-3.5-flash-lite";

export type GuardrailResult = "ON_TOPIC" | "OFF_TOPIC";

async function viaGroq(input: string): Promise<string> {
  const res = await new Groq({ apiKey: process.env.GROQ_API_KEY ?? "" }).chat.completions.create({
    model: GROQ_GUARDRAIL_MODEL,
    max_tokens: 300, // reasoning models use some of these tokens before the one-word answer
    reasoning_effort: "low",
    temperature: 0,
    messages: [
      { role: "system", content: GUARDRAIL_PROMPT },
      { role: "user", content: input },
    ],
  });
  return res.choices[0]?.message?.content ?? "";
}

async function viaGemini(input: string): Promise<string> {
  let lastError: unknown = new Error("no Gemini model available");
  for (const modelName of [...new Set([GEMINI_GUARDRAIL_MODEL, ...GEMINI_MODELS])]) {
    if (!geminiAvailable(modelName)) continue;
    try {
      const model = new GoogleGenerativeAI(process.env.GEMINI_API_KEY ?? "").getGenerativeModel({
        model: modelName,
        systemInstruction: GUARDRAIL_PROMPT,
        generationConfig: { maxOutputTokens: 64, temperature: 0 },
      });
      return (await model.generateContent(input)).response.text();
    } catch (err) {
      noteGeminiFailure(modelName, err);
      lastError = err;
    }
  }
  throw lastError;
}

// `context` is the previous Guru reply (short), so follow-ups like "why?" still count as on-topic.
export async function checkTopic(message: string, context = ""): Promise<GuardrailResult> {
  const input =
    (context ? `Previous tutor reply (for context): ${context.slice(0, 200)}\n\n` : "") +
    `Student message: ${message.slice(0, 500)}`;

  let answer = "";
  try {
    answer = await viaGroq(input);
  } catch (err) {
    console.error("[guardrail] Groq failed:", err instanceof Error ? err.message.slice(0, 160) : err);
    try {
      answer = await viaGemini(input);
    } catch (err2) {
      console.error("[guardrail] Gemini failed:", err2 instanceof Error ? err2.message.slice(0, 160) : err2);
      return "ON_TOPIC"; // fail open
    }
  }
  return answer.toUpperCase().includes("OFF_TOPIC") ? "OFF_TOPIC" : "ON_TOPIC";
}
