// GET /api/health: a safe self-check for a deployed site. Open it in a browser to see what the server sees.
// It never shows any secret: only whether each setting exists, whether it looks malformed, and the HTTP status
// each provider returns for a harmless "list models" request (which does not use up generation quota).

import { checkRateLimit } from "@/lib/rateLimit";

const NAMES = [
  "GEMINI_API_KEY",
  "GROQ_API_KEY",
  "NEXT_PUBLIC_SUPABASE_URL",
  "NEXT_PUBLIC_SUPABASE_ANON_KEY",
  "SUPABASE_SERVICE_ROLE_KEY",
  "PYTHON_TOOL_TOKEN",
  "LIVE_TOOL_SECRET",
] as const;

// Common copy-paste mistakes when adding a key in a dashboard.
function describe(value: string | undefined) {
  if (!value) return { set: false };
  return {
    set: true,
    length: value.length,
    hasSpaceOrNewline: /\s/.test(value),
    hasQuotes: /^["'`]|["'`]$/.test(value),
    looksLikeNamePasted: /^[A-Z_]+=/.test(value), // someone pasted "GEMINI_API_KEY=..." as the value
  };
}

async function status(url: string, headers: Record<string, string>): Promise<string> {
  try {
    const res = await fetch(url, { headers, signal: AbortSignal.timeout(8000) });
    return res.ok ? `ok (${res.status})` : `HTTP ${res.status}`;
  } catch (err) {
    return `failed: ${err instanceof Error ? err.message.slice(0, 80) : "unknown"}`;
  }
}

export async function GET(req: Request) {
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0].trim() || "unknown";
  if (!checkRateLimit(`health:${ip}`, 30).ok) return Response.json({ error: "Too many checks. Try again later." }, { status: 429 });

  const env = Object.fromEntries(NAMES.map((n) => [n, describe(process.env[n])]));
  const gemini = process.env.GEMINI_API_KEY?.trim();
  const groq = process.env.GROQ_API_KEY?.trim();

  const [geminiStatus, groqStatus] = await Promise.all([
    gemini ? status("https://generativelanguage.googleapis.com/v1beta/models?pageSize=1", { "x-goog-api-key": gemini }) : "no key",
    groq ? status("https://api.groq.com/openai/v1/models", { Authorization: `Bearer ${groq}`, "User-Agent": "guru-health" }) : "no key",
  ]);

  return Response.json(
    {
      where: process.env.VERCEL ? `vercel (${process.env.VERCEL_ENV ?? "?"}, ${process.env.VERCEL_REGION ?? "?"})` : "local",
      env,
      providers: { gemini: geminiStatus, groq: groqStatus },
      hint:
        "A provider showing HTTP 400/401/403 means that key is wrong. 'no key' means it is missing in this deployment's environment " +
        "variables. After changing variables in Vercel you must redeploy.",
    },
    { headers: { "Cache-Control": "no-store" } }
  );
}
