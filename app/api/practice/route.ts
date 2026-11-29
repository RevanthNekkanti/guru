// POST /api/practice
// body: { subject, classLevel: 11|12, topic, count?: 3-10, difficulty?: "easy"|"medium"|"hard", board? }
// returns: { questions: [{ question, options[4], answer, explanation }] }
// Counts as one message toward the daily limit (logged in) or the IP limit (guest).

import { checkTopic } from "@/lib/guardrail";
import { DEFAULT_BOARD, isBoardId } from "@/lib/boards";
import { isLanguageId } from "@/lib/languages";
import { DIFFICULTIES, SUBJECTS, generateMcqs, type Difficulty, type Subject } from "@/lib/mcq";
import { getNcertContext } from "@/lib/rag";
import { checkRateLimit } from "@/lib/rateLimit";
import { getUserId } from "@/lib/supabase/server";
import { consumeDaily, DAILY_LIMIT } from "@/lib/usage";

function json(body: object, status = 200) {
  return Response.json(body, { status });
}

export async function POST(req: Request) {
  // Limits
  const userId = await getUserId(req);
  if (userId) {
    if (!(await consumeDaily(userId)).ok) return json({ error: `Daily limit of ${DAILY_LIMIT} reached. Try tomorrow!` }, 429);
  } else {
    const ip = req.headers.get("x-forwarded-for")?.split(",")[0].trim() || "unknown";
    if (!checkRateLimit(`practice:${ip}`, 10).ok) return json({ error: "Practice limit reached for this hour. Log in for more." }, 429);
  }

  // Validate
  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return json({ error: "Invalid request." }, 400);
  }
  const subject = SUBJECTS.find((s) => s === body.subject) as Subject | undefined;
  const classLevel = body.classLevel === 11 || body.classLevel === 12 ? body.classLevel : null;
  const topic = typeof body.topic === "string" ? body.topic.trim().slice(0, 100) : "";
  const difficulty = (DIFFICULTIES.find((d) => d === body.difficulty) ?? "medium") as Difficulty;
  const count = Math.min(10, Math.max(3, Number(body.count) || 5));
  if (!subject || !classLevel || !topic) return json({ error: "Choose a subject, class and topic." }, 400);

  // The topic is free text, so check it is really a study topic.
  if ((await checkTopic(`${subject}: ${topic}`)) === "OFF_TOPIC") {
    return json({ error: "Please enter a topic from your syllabus, e.g. 'Gravitation'." }, 400);
  }

  const context = await getNcertContext(`${subject}: ${topic}`);
  const questions = await generateMcqs({
    subject,
    classLevel,
    topic,
    count,
    difficulty,
    board: isBoardId(body.board) ? body.board : DEFAULT_BOARD,
    language: isLanguageId(body.language) ? body.language : "en",
    context,
  });
  if (questions.length === 0) return json({ error: "Couldn't create questions right now. Please try again." }, 502);
  return json({ questions });
}
