// POST /api/speakable  body: { text }  ->  { script }
// Rewrites a written answer as natural spoken words (see lib/spoken.ts). If it fails, script is ""
// and the app just reads the cleaned-up written text instead.

import { checkRateLimit } from "@/lib/rateLimit";
import { toSpokenScript } from "@/lib/spoken";
import { getUserId } from "@/lib/supabase/server";

export async function POST(req: Request) {
  const who = (await getUserId(req)) ?? req.headers.get("x-forwarded-for")?.split(",")[0].trim() ?? "unknown";
  if (!checkRateLimit(`speakable:${who}`, 100).ok) return Response.json({ script: "" }, { status: 429 });

  let text = "";
  try {
    text = String((await req.json()).text ?? "").trim();
  } catch {
    return Response.json({ script: "" }, { status: 400 });
  }
  if (!text) return Response.json({ script: "" }, { status: 400 });
  return Response.json({ script: await toSpokenScript(text) }, { headers: { "Cache-Control": "no-store" } });
}
