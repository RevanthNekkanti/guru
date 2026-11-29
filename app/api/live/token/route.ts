// POST /api/live/token  body: { board?, language? }
// -> { token, model, toolKey }  for a Gemini Live (native audio) session. Counts as one message
// toward the daily limit (logged in) or a small hourly limit (guest). If this returns an error,
// the app falls back to the normal listen -> answer -> speak voice mode.

import { DEFAULT_BOARD, isBoardId } from "@/lib/boards";
import { isLanguageId } from "@/lib/languages";
import { isVoiceId } from "@/lib/voices";
import { LIVE_MODEL, LiveTokenError, makeToolKey, mintLiveToken } from "@/lib/live";
import { checkRateLimit } from "@/lib/rateLimit";
import { getUserId } from "@/lib/supabase/server";
import { consumeDaily, DAILY_LIMIT } from "@/lib/usage";

function json(body: object, status = 200) {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

export async function POST(req: Request) {
  if (process.env.LIVE_VOICE === "off") return json({ error: "Live voice is turned off." }, 404);

  const userId = await getUserId(req);
  if (userId) {
    if (!(await consumeDaily(userId)).ok) return json({ error: `Daily limit of ${DAILY_LIMIT} reached.` }, 429);
  } else {
    const ip = req.headers.get("x-forwarded-for")?.split(",")[0].trim() || "unknown";
    if (!checkRateLimit(`live:${ip}`, Number(process.env.GUEST_LIVE_SESSIONS_PER_HOUR) || 10).ok) {
      return json({ error: "Live voice limit reached for this hour. Log in for more." }, 429);
    }
  }

  let body: { board?: unknown; language?: unknown; voice?: unknown } = {};
  try {
    body = await req.json();
  } catch {
    /* use defaults */
  }
  const board = isBoardId(body.board) ? body.board : DEFAULT_BOARD;
  const language = isLanguageId(body.language) ? body.language : "auto";

  try {
    const token = await mintLiveToken(board, language, isVoiceId(body.voice) ? body.voice : undefined);
    return json({ token, model: LIVE_MODEL, toolKey: makeToolKey() });
  } catch (err) {
    const status = err instanceof LiveTokenError && err.status === 429 ? 429 : 503;
    return json({ error: err instanceof Error ? err.message : "Live voice is unavailable." }, status);
  }
}
