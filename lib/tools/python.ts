// Tool: run_python. Lets Guru do exact calculations by running a short Python snippet.
// Locally we start `python api/python/run.py --run`; on Vercel we call the deployed
// Python function at /api/python/run. See api/python/run.py for the safety rules.

import { spawn } from "node:child_process";
import path from "node:path";

export type ToolResult = { ok: boolean; output?: string; error?: string };

// Description the AI model reads to decide when to use the tool.
export const PYTHON_TOOL = {
  name: "run_python",
  description:
    "Run a short Python snippet to do exact arithmetic for numerical problems (physics, chemistry, maths). " +
    "math, statistics and Fraction are pre-loaded; do NOT import anything. Use print() or end with an expression to see results.",
};

function runLocally(code: string): Promise<ToolResult> {
  return new Promise((resolve) => {
    const python = process.env.PYTHON_BIN || (process.platform === "win32" ? "python" : "python3");
    // Local-dev only (on Vercel we call the deployed function instead), so tell the
    // bundler not to trace this path into the server build.
    const script = path.join(/*turbopackIgnore: true*/ process.cwd(), "api", "python", "run.py");
    const child = spawn(/*turbopackIgnore: true*/ python, ["-I", script, "--run"], { stdio: ["pipe", "pipe", "ignore"] });
    let out = "";
    // Safety net in case the script itself hangs.
    const timer = setTimeout(() => child.kill(), 7000);
    child.stdout.on("data", (d) => (out += d));
    child.on("error", () => {
      clearTimeout(timer);
      resolve({ ok: false, error: "Python is not available on the server" });
    });
    child.on("close", () => {
      clearTimeout(timer);
      try {
        resolve(JSON.parse(out.trim().split("\n").pop() ?? ""));
      } catch {
        resolve({ ok: false, error: "Python tool failed" });
      }
    });
    child.stdin.end(code);
  });
}

async function runOnVercel(code: string): Promise<ToolResult> {
  try {
    const res = await fetch(`https://${process.env.VERCEL_URL}/api/python/run`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-internal-token": process.env.PYTHON_TOOL_TOKEN ?? "",
      },
      body: JSON.stringify({ code }),
      signal: AbortSignal.timeout(10000),
    });
    return (await res.json()) as ToolResult;
  } catch {
    return { ok: false, error: "Python tool unreachable" };
  }
}

export async function runPython(code: string): Promise<string> {
  const result = process.env.VERCEL ? await runOnVercel(code) : await runLocally(code);
  return result.ok ? result.output ?? "" : `ERROR: ${result.error}`;
}
