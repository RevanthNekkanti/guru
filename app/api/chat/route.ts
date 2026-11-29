// POST /api/chat
// body: { messages: [{ role, content }, ...], board?: string, language?: string, voice?: boolean, chatId?: string }
// header (optional): Authorization: Bearer <Supabase access token>  -> logged-in student
//
// Flow: who is it? -> limit -> validate -> guardrail -> NCERT search -> stream reply -> save chat.
// Logged-in students: daily limit + saved history. Guests: IP limit, nothing saved.

import { checkTopic } from "@/lib/guardrail";
import { streamReply, type ChatMessage } from "@/lib/llm";
import { refusalFor } from "@/lib/prompts";
import { checkRateLimit, LIMIT as GUEST_LIMIT } from "@/lib/rateLimit";
import { DEFAULT_BOARD, isBoardId } from "@/lib/boards";
import { isLanguageId } from "@/lib/languages";
import { getUserId } from "@/lib/supabase/server";
import { consumeDaily, DAILY_LIMIT } from "@/lib/usage";
import { getOrCreateChat, saveMessage } from "@/lib/history";
import { getNcertContext } from "@/lib/rag";

const MAX_CHARS = 2000;
const encoder = new TextEncoder();

function textResponse(text: string, status = 200, headers: HeadersInit = {}) {
  return new Response(text, {
    status,
    headers: { "Content-Type": "text/plain; charset=utf-8", ...headers },
  });
}

export async function POST(req: Request) {
  // 1. Who is asking, and are they within their limit?
  const userId = await getUserId(req);
  if (userId) {
    const daily = await consumeDaily(userId);
    if (!daily.ok) {
      return textResponse(`You've used today's ${DAILY_LIMIT} messages. Your limit resets at midnight (IST). 🌙`, 429);
    }
  } else {
    // Vercel/most proxies put the real IP in x-forwarded-for.
    const ip = req.headers.get("x-forwarded-for")?.split(",")[0].trim() || "unknown";
    const limit = checkRateLimit(ip);
    if (!limit.ok) {
      return textResponse(`You've reached the hourly limit (${GUEST_LIMIT} messages). Log in for more, or try again later.`, 429, {
        "Retry-After": String(limit.retryAfterSec),
      });
    }
  }

  // 2. Validate input.
  let body: { messages?: unknown; board?: unknown; language?: unknown; voice?: unknown; chatId?: unknown };
  try {
    body = await req.json();
  } catch {
    return textResponse("Invalid request.", 400);
  }
  const raw: unknown[] = Array.isArray(body.messages) ? body.messages : [];
  const messages: ChatMessage[] = [];
  for (const m of raw.slice(-10)) {
    const msg = m as Partial<ChatMessage> | null;
    if (msg && (msg.role === "user" || msg.role === "assistant") && typeof msg.content === "string") {
      // Cap every message so nobody can sneak in a huge history.
      messages.push({ role: msg.role, content: msg.content.slice(0, MAX_CHARS * 2) });
    }
  }
  const last = messages[messages.length - 1];
  if (!last || last.role !== "user" || !last.content.trim()) {
    return textResponse("Please type a question.", 400);
  }
  if (last.content.length > MAX_CHARS) {
    return textResponse(`Message too long (max ${MAX_CHARS} characters).`, 400);
  }
  const board = isBoardId(body.board) ? body.board : DEFAULT_BOARD;
  const language = isLanguageId(body.language) ? body.language : "auto";
  const voice = body.voice === true; // student is in voice mode: short spoken-style answer

  // 3. Logged in? Open (or continue) the saved chat and store the question.
  let chatId: string | null = null;
  if (userId) {
    chatId = await getOrCreateChat(userId, typeof body.chatId === "string" ? body.chatId : undefined, last.content, board);
    if (chatId) await saveMessage(chatId, userId, "user", last.content);
  }
  const headers: Record<string, string> = { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" };
  if (chatId) headers["X-Chat-Id"] = chatId;
  const save = (text: string) => (userId && chatId ? saveMessage(chatId, userId, "assistant", text) : undefined);

  // 4. Guardrail: refuse non-study topics without calling the main model.
  const prevReply = [...messages].reverse().find((m) => m.role === "assistant")?.content ?? "";
  if ((await checkTopic(last.content, prevReply)) === "OFF_TOPIC") {
    const refusal = refusalFor(language, last.content);
    await save(refusal);
    return new Response(refusal, { headers });
  }

  // 5. Look up relevant NCERT text (returns "" if search isn't set up).
  const context = await getNcertContext(last.content);

  // 6. Stream the answer chunk by chunk, then save the full reply.
  let cancelled = false; // set if the student closes the tab / loses connection
  const stream = new ReadableStream({
    async start(controller) {
      let full = "";
      try {
        for await (const text of streamReply(messages, { board, language, context, voice })) {
          if (cancelled) break;
          full += text;
          controller.enqueue(encoder.encode(text));
        }
      } catch (err) {
        if (!cancelled) {
          console.error("[chat] stream failed:", err);
          const note = "\n\n⚠️ Sorry, Guru is having trouble right now. Please try again in a minute.";
          controller.enqueue(encoder.encode(note));
          full += note;
        }
      }
      if (!cancelled) controller.close();
      if (full.trim()) await save(full); // keep whatever we generated, even if they left
    },
    cancel() {
      cancelled = true;
    },
  });
  return new Response(stream, { headers });
}
