// NCERT search (RAG = Retrieval-Augmented Generation):
//   1. turn the student's question into an embedding (a list of numbers capturing its meaning)
//   2. ask Supabase pgvector for the NCERT chunks with the closest meaning
//   3. give those excerpts to the tutor model so answers follow the textbook
// Everything here fails quietly: if search isn't set up, Guru still answers normally.

import { createServiceClient, supabaseConfigured } from "../supabase/server";

const EMBED_MODEL = "gemini-embedding-001";
export const EMBED_DIMS = 768; // must match vector(768) in supabase/schema.sql
const MIN_SIMILARITY = 0.55;

async function embedQuery(text: string): Promise<number[] | null> {
  try {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${EMBED_MODEL}:embedContent`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": process.env.GEMINI_API_KEY ?? "" },
        body: JSON.stringify({
          content: { parts: [{ text }] },
          taskType: "RETRIEVAL_QUERY",
          outputDimensionality: EMBED_DIMS,
        }),
        signal: AbortSignal.timeout(5000),
      }
    );
    if (!res.ok) return null;
    return (await res.json()).embedding?.values ?? null;
  } catch {
    return null;
  }
}

// Chips send messages like "Physics: why is..."; use that as a subject filter.
const SUBJECTS = ["physics", "chemistry", "botany", "zoology", "maths"];
function subjectFrom(question: string): string | null {
  const first = question.split(":")[0].trim().toLowerCase();
  return SUBJECTS.includes(first) ? first : null;
}

// Returns a text block of relevant NCERT excerpts, or "" if none found / not configured.
export async function getNcertContext(question: string): Promise<string> {
  if (!supabaseConfigured() || !process.env.GEMINI_API_KEY) return "";
  const embedding = await embedQuery(question.slice(0, 1000));
  if (!embedding) return "";

  const { data, error } = await createServiceClient().rpc("match_ncert_chunks", {
    query_embedding: embedding,
    match_count: 4,
    filter_subject: subjectFrom(question),
    filter_class: null,
  });
  if (error || !data) return "";

  return (data as { subject: string; class_level: number; chapter: string; page: number | null; content: string; similarity: number }[])
    .filter((r) => r.similarity >= MIN_SIMILARITY)
    .map((r) => `[NCERT ${r.subject} Class ${r.class_level}, ${r.chapter}${r.page ? `, p.${r.page}` : ""}]\n${r.content}`)
    .join("\n\n");
}
