// Guru's "agent": streams a reply from Gemini (primary) and lets the model call the
// run_python tool when it needs exact maths. If Gemini fails (e.g. 429 rate limit)
// BEFORE sending anything, we retry once with Groq (fallback), which has the same tool.
// API keys are read from process.env, so this file must only run on the server.
//
// The agent loop (same idea for both providers):
//   ask model -> if it asks for a tool, run it, give the result back, ask again -> final answer
// We stop after MAX_STEPS rounds so a confused model can't loop forever.

import { GoogleGenerativeAI, SchemaType, type Content, type Part } from "@google/generative-ai";
import Groq from "groq-sdk";
import { TUTOR_SYSTEM_PROMPT, TOOL_INSTRUCTIONS, VOICE_INSTRUCTIONS } from "./prompts";
import { boardInstruction, type BoardId } from "./boards";
import { languageInstruction, type LanguageId } from "./languages";
import { PYTHON_TOOL, runPython } from "./tools/python";

export type ChatMessage = { role: "user" | "assistant"; content: string };

// `||` (not `??`) so an empty value in .env.local still falls back to the default.
export const GEMINI_MODEL = process.env.GEMINI_MODEL || "gemini-3.8-flash";
export const GROQ_MODEL = process.env.GROQ_MODEL || "openai/gpt-oss-120b";
// Gemini models get busy (503) or rate limited (429) at times, so we try a short chain
// of free models in order before falling back to Groq. Override with GEMINI_FALLBACK_MODELS.
export const GEMINI_MODELS = [
  ...new Set(
    [GEMINI_MODEL, ...(process.env.GEMINI_FALLBACK_MODELS || "gemini-3.6-flash").split(",")]
      .map((m) => m.trim())
      .filter(Boolean)
  ),
];

// The Gemini free tier has a small DAILY request limit per model (it answers 429 once used up) and
// models are sometimes busy (503). Remember which ones just failed and skip them for a while, so we
// don't waste a call and a second of waiting on every message.
const blockedUntil = new Map<string, number>();

export function geminiAvailable(model: string): boolean {
  return (blockedUntil.get(model) ?? 0) < Date.now();
}

export function noteGeminiFailure(model: string, err: unknown) {
  const status = (err as { status?: number })?.status;
  if (status === 429) blockedUntil.set(model, Date.now() + 15 * 60 * 1000); // out of quota: retry in 15 min
  else if (status === 503 || status === 500) blockedUntil.set(model, Date.now() + 60 * 1000); // busy: retry in 1 min
}

const MAX_HISTORY = 10; // only the last ~10 messages are sent, to save tokens
const MAX_STEPS = 4; // max model <-> tool rounds per question

export type ReplyOptions = {
  board?: BoardId; // which education board the student follows
  language?: LanguageId; // reply language ("auto" = match the student)
  context?: string; // NCERT excerpts found by lib/rag (may be empty)
  voice?: boolean; // true when the answer will be read aloud: keep it short and spoken-style
};

// Builds the full system prompt: base tutor prompt + tools + board + NCERT excerpts.
function buildSystemPrompt({ board, language, context, voice }: ReplyOptions): string {
  let prompt = TUTOR_SYSTEM_PROMPT + TOOL_INSTRUCTIONS + languageInstruction(language ?? "auto");
  if (board) prompt += boardInstruction(board);
  if (voice) prompt += VOICE_INSTRUCTIONS;
  if (context) {
    prompt +=
      "\n\nNCERT excerpts that may help (use them if relevant, and mention the chapter; " +
      "if they don't cover the question, answer from your own knowledge and say it isn't from the excerpt):\n" +
      context;
  }
  return prompt;
}

// ---------- Gemini ----------
async function* streamGemini(history: ChatMessage[], system: string, modelName: string): AsyncGenerator<string> {
  const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY ?? "");
  const model = genAI.getGenerativeModel({
    model: modelName,
    systemInstruction: system,
    tools: [
      {
        functionDeclarations: [
          {
            name: PYTHON_TOOL.name,
            description: PYTHON_TOOL.description,
            parameters: {
              type: SchemaType.OBJECT,
              properties: { code: { type: SchemaType.STRING, description: "Python code to run" } },
              required: ["code"],
            },
          },
        ],
      },
    ],
  });

  // Gemini calls the assistant role "model".
  const contents: Content[] = history.map((m) => ({
    role: m.role === "assistant" ? "model" : "user",
    parts: [{ text: m.content }],
  }));

  for (let step = 0; step < MAX_STEPS; step++) {
    const result = await model.generateContentStream({ contents });
    result.response.catch(() => {}); // the SDK also rejects this promise if the stream breaks; we handle that below
    const modelParts: Part[] = [];
    const calls: { name: string; args: Record<string, unknown> }[] = [];

    for await (const chunk of result.stream) {
      for (const part of chunk.candidates?.[0]?.content?.parts ?? []) {
        if (part.text) {
          modelParts.push(part);
          yield part.text; // stream text to the student right away
        }
        if (part.functionCall) {
          modelParts.push(part); // keep the original part (Gemini 3 needs its extra fields back)
          calls.push({ name: part.functionCall.name, args: part.functionCall.args as Record<string, unknown> });
        }
      }
    }
    if (calls.length === 0) return; // no tool needed: the answer is complete

    // Run each requested tool and send the results back to the model.
    const responses: Part[] = [];
    for (const call of calls) {
      const output = call.name === PYTHON_TOOL.name ? await runPython(String(call.args.code ?? "")) : "ERROR: unknown tool";
      responses.push({ functionResponse: { name: call.name, response: { result: output } } });
    }
    contents.push({ role: "model", parts: modelParts }, { role: "user", parts: responses });
  }
}

// ---------- Groq (OpenAI-style API) ----------
async function* streamGroq(history: ChatMessage[], system: string): AsyncGenerator<string> {
  const groq = new Groq({ apiKey: process.env.GROQ_API_KEY ?? "" });
  const messages: Groq.Chat.ChatCompletionMessageParam[] = [
    { role: "system", content: system },
    ...history,
  ];

  for (let step = 0; step < MAX_STEPS; step++) {
    const stream = await groq.chat.completions.create({
      model: GROQ_MODEL,
      stream: true,
      messages,
      tools: [
        {
          type: "function",
          function: {
            name: PYTHON_TOOL.name,
            description: PYTHON_TOOL.description,
            parameters: {
              type: "object",
              properties: { code: { type: "string", description: "Python code to run" } },
              required: ["code"],
            },
          },
        },
      ],
    });

    let text = "";
    // Tool calls arrive in small pieces; collect them by index.
    const calls: { id: string; name: string; args: string }[] = [];
    for await (const chunk of stream) {
      const delta = chunk.choices[0]?.delta;
      if (delta?.content) {
        text += delta.content;
        yield delta.content;
      }
      for (const tc of delta?.tool_calls ?? []) {
        const c = (calls[tc.index] ??= { id: "", name: "", args: "" });
        if (tc.id) c.id = tc.id;
        if (tc.function?.name) c.name = tc.function.name;
        if (tc.function?.arguments) c.args += tc.function.arguments;
      }
    }
    if (calls.length === 0) return;

    messages.push({
      role: "assistant",
      content: text || null,
      tool_calls: calls.map((c) => ({ id: c.id, type: "function", function: { name: c.name, arguments: c.args } })),
    });
    for (const c of calls) {
      let code = "";
      try {
        code = String(JSON.parse(c.args || "{}").code ?? "");
      } catch {
        /* bad JSON from the model: run empty code, the error goes back to it */
      }
      const output = c.name === PYTHON_TOOL.name ? await runPython(code) : "ERROR: unknown tool";
      messages.push({ role: "tool", tool_call_id: c.id, content: output });
    }
  }
}

// ---------- Public entry ----------
// If a model dies half way through an answer, the next one continues from the text already sent.
const CONTINUE_PROMPT =
  "Please continue your previous answer from exactly where it stopped. Do not repeat anything and do not greet again.";

export async function* streamReply(messages: ChatMessage[], options: ReplyOptions = {}): AsyncGenerator<string> {
  const system = buildSystemPrompt(options);
  let history = messages.slice(-MAX_HISTORY);
  // Gemini requires the conversation to start with a user message.
  while (history.length > 0 && history[0].role !== "user") history = history.slice(1);

  let partial = ""; // text already sent to the student
  const current = (): ChatMessage[] =>
    partial
      ? [...history, { role: "assistant", content: partial }, { role: "user", content: CONTINUE_PROMPT }]
      : history;

  for (const modelName of GEMINI_MODELS) {
    if (!geminiAvailable(modelName)) continue;
    try {
      for await (const text of streamGemini(current(), system, modelName)) {
        partial += text;
        yield text;
      }
      return;
    } catch (err) {
      noteGeminiFailure(modelName, err);
      console.error(`[llm] ${modelName} failed:`, err instanceof Error ? err.message.slice(0, 160) : err);
    }
  }

  // Fallback: Groq (also continues from any partial text).
  console.warn("[llm] Using Groq");
  for await (const text of streamGroq(current(), system)) {
    partial += text;
    yield text;
  }
}
