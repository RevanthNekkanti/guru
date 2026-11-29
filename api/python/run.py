"""
Guru's Python calculator tool.

Two ways this file is used:
  1. Locally (npm run dev): Node starts `python api/python/run.py --run`, sends code on stdin,
     reads one JSON line from stdout.
  2. On Vercel: this file is deployed as a Python function at /api/python/run (class `handler`
     below). It starts itself in a child process the same way, so the logic is identical.

SAFETY: the code is written by an AI model, so we never trust it.
  - AST check: no imports, no dunder (__x__) access, no open/eval/exec/getattr etc.
  - Only a small set of safe builtins plus `math`, `statistics`, `fractions`, `random` is available.
  - Child process gets an EMPTY environment (API keys are invisible to it) and a 5s time limit.
This is a sensible first layer, not a perfect jail. Don't add network/file access to it.
"""

import ast
import contextlib
import io
import json
import math
import os
import statistics
import subprocess
import sys
from fractions import Fraction
from http.server import BaseHTTPRequestHandler

TIME_LIMIT_SEC = 5
MAX_CODE_CHARS = 4000
MAX_OUTPUT_CHARS = 2000

BANNED_NAMES = {
    "eval", "exec", "compile", "open", "input", "breakpoint", "help", "dir", "vars",
    "globals", "locals", "getattr", "setattr", "delattr", "type", "memoryview",
    "__import__", "exit", "quit",
}
BANNED_ATTRS = {"format", "format_map"}  # string-format tricks can reach hidden attributes

SAFE_BUILTINS = {
    name: getattr(__builtins__, name) if not isinstance(__builtins__, dict) else __builtins__[name]
    for name in [
        "abs", "all", "any", "bool", "dict", "divmod", "enumerate", "filter", "float", "int",
        "len", "list", "map", "max", "min", "pow", "print", "range", "reversed", "round",
        "set", "sorted", "str", "sum", "tuple", "zip", "isinstance",
    ]
}


def check_code(tree: ast.AST) -> None:
    """Raise ValueError if the code uses anything we don't allow."""
    for node in ast.walk(tree):
        if isinstance(node, (ast.Import, ast.ImportFrom)):
            raise ValueError("imports are not allowed; math, statistics, Fraction are already available")
        if isinstance(node, ast.Name) and (node.id in BANNED_NAMES or node.id.startswith("__")):
            raise ValueError(f"'{node.id}' is not allowed")
        if isinstance(node, ast.Attribute) and (node.attr.startswith("_") or node.attr in BANNED_ATTRS):
            raise ValueError(f"attribute '{node.attr}' is not allowed")


def run_code(code: str) -> dict:
    """Run the code and return {"ok": True, "output": ...} or {"ok": False, "error": ...}."""
    if len(code) > MAX_CODE_CHARS:
        return {"ok": False, "error": "code too long"}
    try:
        tree = ast.parse(code, mode="exec")
        check_code(tree)
        scope = {
            "__builtins__": SAFE_BUILTINS,
            "math": math,
            "statistics": statistics,
            "Fraction": Fraction,
        }
        # If the last line is an expression (e.g. `2*9.8*6.4e6`), also show its value.
        last_value = None
        if tree.body and isinstance(tree.body[-1], ast.Expr):
            last_expr = ast.Expression(tree.body.pop().value)
            ast.fix_missing_locations(last_expr)
        else:
            last_expr = None
        buffer = io.StringIO()
        with contextlib.redirect_stdout(buffer):
            exec(compile(tree, "<guru>", "exec"), scope)
            if last_expr is not None:
                last_value = eval(compile(last_expr, "<guru>", "eval"), scope)
        output = buffer.getvalue()
        if last_value is not None:
            output += repr(last_value)
        return {"ok": True, "output": (output.strip() or "(no output)")[:MAX_OUTPUT_CHARS]}
    except Exception as e:  # report any error back so the model can fix its code
        return {"ok": False, "error": f"{type(e).__name__}: {e}"[:500]}


def run_in_child(code: str) -> dict:
    """Run `run_code` in a fresh process with an empty environment and a time limit."""
    env = {}
    if os.name == "nt" and os.environ.get("SYSTEMROOT"):
        env["SYSTEMROOT"] = os.environ["SYSTEMROOT"]  # Windows needs this to start Python
    try:
        proc = subprocess.run(
            [sys.executable, os.path.abspath(__file__), "--run"],
            input=code, capture_output=True, text=True, timeout=TIME_LIMIT_SEC, env=env,
        )
        return json.loads(proc.stdout.strip().splitlines()[-1])
    except subprocess.TimeoutExpired:
        return {"ok": False, "error": f"timed out after {TIME_LIMIT_SEC}s"}
    except Exception:
        return {"ok": False, "error": "could not run code"}


# ---- Vercel entry point: POST /api/python/run  body {"code": "..."} ----
class handler(BaseHTTPRequestHandler):
    def do_POST(self):
        token = os.environ.get("PYTHON_TOOL_TOKEN")
        if token and self.headers.get("x-internal-token") != token:
            return self._send(401, {"ok": False, "error": "unauthorized"})
        try:
            length = min(int(self.headers.get("content-length", 0)), 10_000)
            body = json.loads(self.rfile.read(length) or b"{}")
            result = run_in_child(str(body.get("code", "")))
        except Exception:
            result = {"ok": False, "error": "bad request"}
        self._send(200, result)

    def _send(self, status, payload):
        data = json.dumps(payload).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.end_headers()
        self.wfile.write(data)


# ---- Local / child-process entry: read code from stdin, print one JSON line ----
if __name__ == "__main__" and "--run" in sys.argv:
    print(json.dumps(run_code(sys.stdin.read())))
