// POST /api/live/tool  body: { key, name, args }  ->  { result: string }
// Runs a tool the Live voice model asked for (calculator or NCERT search) on the server.
// `key` is the signed key handed out with the session token, so random callers are rejected.

import { checkRateLimit } from "@/lib/rateLimit";
import { getNcertContext } from "@/lib/rag";
import { NCERT_TOOL, verifyToolKey } from "@/lib/live";
import { PYTHON_TOOL, runPython } from "@/lib/tools/python";

function json(body: object, status = 200) {
  return Response.json(body, { status });
}

export async function POST(req: Request) {
  let body: { key?: unknown; name?: unknown; args?: { code?: unknown; query?: unknown } };
  try {
    body = await req.json();
  } catch {
    return json({ error: "Invalid request." }, 400);
  }
  if (!verifyToolKey(body.key)) return json({ error: "Session expired." }, 401);

  const ip = req.headers.get("x-forwarded-for")?.split(",")[0].trim() || "unknown";
  if (!checkRateLimit(`livetool:${ip}`, 120).ok) return json({ result: "ERROR: too many tool calls" }, 429);

  if (body.name === PYTHON_TOOL.name) {
    return json({ result: (await runPython(String(body.args?.code ?? "").slice(0, 4000))).slice(0, 1500) });
  }
  if (body.name === NCERT_TOOL.name) {
    const found = await getNcertContext(String(body.args?.query ?? "").slice(0, 300));
    return json({ result: (found || "No matching NCERT text found.").slice(0, 2500) });
  }
  return json({ result: "ERROR: unknown tool" });
}
