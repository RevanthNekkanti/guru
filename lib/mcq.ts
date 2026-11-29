// Generates multiple-choice questions with the LLM (Gemini first, Groq as backup).
// The model must answer in JSON; we check the shape before trusting it.

import { GoogleGenerativeAI } from "@google/generative-ai";
import Groq from "groq-sdk";
import { boardInstruction, type BoardId } from "./boards";
import { languageInstruction, type LanguageId } from "./languages";
import { GEMINI_MODELS, GROQ_MODEL, geminiAvailable, noteGeminiFailure } from "./llm";

export const SUBJECTS = ["physics", "chemistry", "botany", "zoology", "maths"] as const;
export type Subject = (typeof SUBJECTS)[number];
export const DIFFICULTIES = ["easy", "medium", "hard"] as const;
export type Difficulty = (typeof DIFFICULTIES)[number];

export type Mcq = { question: string; options: string[]; answer: number; explanation: string };

export type McqRequest = {
  subject: Subject;
  classLevel: 11 | 12;
  topic: string;
  count: number;
  difficulty: Difficulty;
  board: BoardId;
  language: LanguageId;
  context: string; // NCERT excerpts (may be empty)
};

function systemPrompt(r: McqRequest): string {
  return (
    "You write multiple-choice questions for Telangana/AP Intermediate and NEET students. " +
    `Write exactly ${r.count} ${r.difficulty} MCQs for ${r.subject}, Class ${r.classLevel}, topic: "${r.topic}". ` +
    "Use NCERT terminology. Each question has exactly 4 options, exactly one correct. Vary which option is correct. " +
    "Never invent facts; skip anything you are unsure about. Write each explanation in 1-3 short sentences. " +
    "Use LaTeX for formulas ($...$ inline). Because the output is JSON, write every backslash twice (e.g. \\\\frac). " +
    'Reply with ONLY JSON in this shape: {"questions":[{"question":"...","options":["...","...","...","..."],"answer":0,"explanation":"..."}]} ' +
    "where answer is the index (0-3) of the correct option. Do not put option letters (A, B...) inside the option text." +
    boardInstruction(r.board) +
    languageInstruction(r.language === "auto" ? "en" : r.language) +
    " Write the question, options and explanation in that language (JSON keys stay in English)." +
    (r.context ? `\n\nBase the questions on these NCERT excerpts where relevant:\n${r.context}` : "")
  );
}

// Parses and validates the model's JSON. Returns [] if anything is badly shaped.
function parseMcqs(text: string): Mcq[] {
  try {
    const cleaned = text.replace(/^```(?:json)?/i, "").replace(/```$/, "").trim();
    const list = JSON.parse(cleaned).questions;
    if (!Array.isArray(list)) return [];
    return list.filter(
      (q): q is Mcq =>
        typeof q?.question === "string" &&
        Array.isArray(q.options) &&
        q.options.length === 4 &&
        q.options.every((o: unknown) => typeof o === "string") &&
        Number.isInteger(q.answer) &&
        q.answer >= 0 &&
        q.answer <= 3 &&
        typeof q.explanation === "string"
    );
  } catch {
    return [];
  }
}

async function viaGemini(r: McqRequest): Promise<string> {
  let lastError: unknown = new Error("no Gemini model available");
  for (const modelName of GEMINI_MODELS) {
    if (!geminiAvailable(modelName)) continue;
    try {
      const model = new GoogleGenerativeAI(process.env.GEMINI_API_KEY ?? "").getGenerativeModel({
        model: modelName,
        systemInstruction: systemPrompt(r),
        generationConfig: { responseMimeType: "application/json", maxOutputTokens: 8000, temperature: 0.7 },
      });
      return (await model.generateContent(`Write the ${r.count} questions now.`)).response.text();
    } catch (err) {
      noteGeminiFailure(modelName, err);
      lastError = err; // busy or rate limited: try the next model
    }
  }
  throw lastError;
}

async function viaGroq(r: McqRequest): Promise<string> {
  const res = await new Groq({ apiKey: process.env.GROQ_API_KEY ?? "" }).chat.completions.create({
    model: GROQ_MODEL,
    max_tokens: 8000, // reasoning models spend some of these on thinking
    temperature: 0.7,
    response_format: { type: "json_object" },
    messages: [
      { role: "system", content: systemPrompt(r) },
      { role: "user", content: `Write the ${r.count} questions now.` },
    ],
  });
  return res.choices[0]?.message?.content ?? "";
}

export async function generateMcqs(r: McqRequest): Promise<Mcq[]> {
  for (const [name, run] of [["Gemini", viaGemini], ["Groq", viaGroq]] as const) {
    try {
      const mcqs = parseMcqs(await run(r));
      if (mcqs.length > 0) return mcqs.slice(0, r.count);
      console.error(`[mcq] ${name} returned no valid questions`);
    } catch (err) {
      console.error(`[mcq] ${name} failed:`, err instanceof Error ? err.message : err);
    }
  }
  return [];
}
