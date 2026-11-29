"""
Load NCERT chapters into Supabase so Guru can search them.

HOW TO USE
  1. pip install pypdf                      (only needed for PDF files)
  2. Put chapter files in  data/ncert/  named:  <subject>_<class>_<chapter-name>.pdf
       e.g.  physics_11_gravitation.pdf   chemistry_12_solutions.pdf   botany_11_photosynthesis.pdf
       subject = physics | chemistry | botany | zoology | maths      class = 11 | 12
     (.txt files work too.)  Download the books yourself from https://ncert.nic.in/textbook.php
  3. Make sure supabase/schema.sql has been run and .env.local has the Supabase + GEMINI keys.
  4. python scripts/ingest_ncert.py            (add --dry-run first to just count chunks)

Re-running is safe: a file's old chunks are deleted before the new ones are inserted.
Uses only the Python standard library (plus pypdf for PDFs).
"""

import json
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA_DIR = ROOT / "data" / "ncert"
SUBJECTS = {"physics", "chemistry", "botany", "zoology", "maths"}
EMBED_MODEL = "gemini-embedding-001"
DIMS = 768  # must match vector(768) in supabase/schema.sql
CHUNK_CHARS = 1000
OVERLAP_CHARS = 150


def load_env() -> dict:
    """Read KEY=value lines from .env.local (no extra library needed)."""
    env = {}
    path = ROOT / ".env.local"
    if path.exists():
        for line in path.read_text(encoding="utf-8").splitlines():
            if "=" in line and not line.lstrip().startswith("#"):
                k, v = line.split("=", 1)
                env[k.strip()] = v.strip().strip('"').strip("'")
    return env


def split_chunks(text: str) -> list[str]:
    """Cut text into ~1000 character pieces, breaking at sentence ends where possible."""
    text = re.sub(r"[ \t]+", " ", text)
    text = re.sub(r"\n{2,}", "\n\n", text).strip()
    chunks, start = [], 0
    while start < len(text):
        end = min(start + CHUNK_CHARS, len(text))
        if end < len(text):
            cut = max(text.rfind(". ", start, end), text.rfind("\n", start, end))
            if cut > start + CHUNK_CHARS // 2:
                end = cut + 1
        piece = text[start:end].strip()
        if len(piece) > 80:  # skip tiny scraps (page numbers, headers)
            chunks.append(piece)
        if end >= len(text):
            break
        start = max(end - OVERLAP_CHARS, start + 1)
    return chunks


def read_pages(path: Path) -> list[tuple[int, str]]:
    """Return [(page_number, text), ...] for a PDF or TXT file."""
    if path.suffix.lower() == ".txt":
        return [(0, path.read_text(encoding="utf-8", errors="ignore"))]
    try:
        from pypdf import PdfReader
    except ImportError:
        sys.exit("pypdf is missing. Run:  pip install pypdf")
    return [(i + 1, p.extract_text() or "") for i, p in enumerate(PdfReader(str(path)).pages)]


def http_json(url: str, body, headers: dict, method="POST"):
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(url, data=data, headers={"Content-Type": "application/json", **headers}, method=method)
    with urllib.request.urlopen(req, timeout=60) as resp:
        raw = resp.read()
        return json.loads(raw) if raw else None


def embed_batch(texts: list[str], api_key: str) -> list[list[float]]:
    """Embed up to 100 texts; wait and retry if the free tier says 'slow down' (429)."""
    url = f"https://generativelanguage.googleapis.com/v1beta/models/{EMBED_MODEL}:batchEmbedContents"
    body = {
        "requests": [
            {
                "model": f"models/{EMBED_MODEL}",
                "content": {"parts": [{"text": t}]},
                "taskType": "RETRIEVAL_DOCUMENT",
                "outputDimensionality": DIMS,
            }
            for t in texts
        ]
    }
    for attempt in range(6):
        try:
            res = http_json(url, body, {"x-goog-api-key": api_key})
            return [e["values"] for e in res["embeddings"]]
        except urllib.error.HTTPError as e:
            if e.code == 429 and attempt < 5:
                wait = 20 * (attempt + 1)
                print(f"    rate limited, waiting {wait}s…")
                time.sleep(wait)
            else:
                sys.exit(f"Embedding failed: HTTP {e.code} {e.read().decode()[:300]}")
    return []


def main():
    dry = "--dry-run" in sys.argv
    env = load_env()
    files = sorted(p for p in DATA_DIR.glob("*") if p.suffix.lower() in (".pdf", ".txt"))
    if not files:
        sys.exit(f"No .pdf/.txt files in {DATA_DIR}. See the instructions at the top of this script.")

    sb_url, sb_key, gem_key = env.get("NEXT_PUBLIC_SUPABASE_URL"), env.get("SUPABASE_SERVICE_ROLE_KEY"), env.get("GEMINI_API_KEY")
    if not dry and not (sb_url and sb_key and gem_key):
        sys.exit("Missing NEXT_PUBLIC_SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY / GEMINI_API_KEY in .env.local")

    total = 0
    for path in files:
        parts = path.stem.split("_", 2)
        if len(parts) < 3 or parts[0].lower() not in SUBJECTS or parts[1] not in ("11", "12"):
            print(f"SKIP {path.name}: name must look like physics_11_gravitation.pdf")
            continue
        subject, class_level, chapter = parts[0].lower(), int(parts[1]), parts[2].replace("-", " ").replace("_", " ").title()

        rows = []  # (page, chunk)
        for page_no, text in read_pages(path):
            rows += [(page_no or None, c) for c in split_chunks(text)]
        print(f"{path.name}: {len(rows)} chunks ({subject}, class {class_level}, {chapter})")
        total += len(rows)
        if dry or not rows:
            continue

        # Replace any earlier copy of this file.
        rest = {"apikey": sb_key, "Authorization": f"Bearer {sb_key}"}
        q = urllib.parse.quote(path.name)
        http_json(f"{sb_url}/rest/v1/ncert_chunks?source=eq.{q}", None, rest, method="DELETE")

        for i in range(0, len(rows), 50):
            batch = rows[i : i + 50]
            vectors = embed_batch([c for _, c in batch], gem_key)
            payload = [
                {"subject": subject, "class_level": class_level, "chapter": chapter, "source": path.name,
                 "page": pg, "content": c, "embedding": v}
                for (pg, c), v in zip(batch, vectors)
            ]
            http_json(f"{sb_url}/rest/v1/ncert_chunks", payload, {**rest, "Prefer": "return=minimal"})
            print(f"    saved {min(i + 50, len(rows))}/{len(rows)}")
            time.sleep(1)

    print(f"\nDone. {total} chunks {'counted (dry run)' if dry else 'saved'}.")


if __name__ == "__main__":
    main()
