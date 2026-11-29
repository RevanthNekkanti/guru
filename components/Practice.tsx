"use client";

// Practice MCQs: pick subject/class/topic -> get questions -> answer -> see score + explanations.

import { useEffect, useState } from "react";
import Markdown from "./Markdown";
import Orb from "./Orb";
import { getBrowserSupabase } from "@/lib/supabase/client";
import { DEFAULT_BOARD, isBoardId } from "@/lib/boards";
import { LANGUAGES, isLanguageId } from "@/lib/languages";
import type { Mcq } from "@/lib/mcq";

const SUBJECTS = ["Physics", "Chemistry", "Botany", "Zoology", "Maths"];

export default function Practice() {
  const [subject, setSubject] = useState("Physics");
  const [classLevel, setClassLevel] = useState(11);
  const [topic, setTopic] = useState("");
  const [difficulty, setDifficulty] = useState("medium");
  const [count, setCount] = useState(5);
  const [language, setLanguage] = useState("en"); // language of the questions
  const [loading, setLoading] = useState(false);

  // Start with the language chosen in the chat screen (if it was a specific one).
  useEffect(() => {
    const saved = localStorage.getItem("guru-language");
    if (isLanguageId(saved) && saved !== "auto") setLanguage(saved);
  }, []);
  const [error, setError] = useState("");
  const [questions, setQuestions] = useState<Mcq[] | null>(null);
  const [picked, setPicked] = useState<(number | null)[]>([]);
  const [submitted, setSubmitted] = useState(false);

  async function start() {
    if (!topic.trim() || loading) return;
    setLoading(true);
    setError("");
    try {
      const headers: Record<string, string> = { "Content-Type": "application/json" };
      const { data } = (await getBrowserSupabase()?.auth.getSession()) ?? { data: { session: null } };
      if (data.session) headers.Authorization = `Bearer ${data.session.access_token}`;
      const saved = localStorage.getItem("guru-board");
      const res = await fetch("/api/practice", {
        method: "POST",
        headers,
        body: JSON.stringify({
          subject: subject.toLowerCase(),
          classLevel,
          topic,
          difficulty,
          count,
          board: isBoardId(saved) ? saved : DEFAULT_BOARD,
          language,
        }),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || "Something went wrong.");
      setQuestions(body.questions);
      setPicked(body.questions.map(() => null));
      setSubmitted(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Network problem. Try again.");
    } finally {
      setLoading(false);
    }
  }

  const score = questions ? questions.filter((q, i) => picked[i] === q.answer).length : 0;
  const allAnswered = picked.length > 0 && picked.every((p) => p !== null);

  return (
    <div className="mx-auto min-h-dvh w-full max-w-2xl pb-10">
      <header className="hud-panel flex items-center gap-3 border-x-0 border-t-0 px-4 py-3">
        <a href="/" className="text-xl text-cyan-300" aria-label="Back to chat">←</a>
        <Orb size={32} />
        <h1 className="hud-mono text-base font-bold uppercase text-cyan-300">Practice Mode</h1>
      </header>

      {!questions ? (
        <form
          className="space-y-4 p-4"
          onSubmit={(e) => {
            e.preventDefault();
            start();
          }}
        >
          <Field label="Subject">
            <div className="flex flex-wrap gap-2">
              {SUBJECTS.map((s) => (
                <Chip key={s} active={s === subject} onClick={() => setSubject(s)}>{s}</Chip>
              ))}
            </div>
          </Field>
          <Field label="Class">
            <div className="flex gap-2">
              {[11, 12].map((c) => (
                <Chip key={c} active={c === classLevel} onClick={() => setClassLevel(c)}>Class {c}</Chip>
              ))}
            </div>
          </Field>
          <Field label="Chapter / topic">
            <input
              value={topic}
              maxLength={100}
              onChange={(e) => setTopic(e.target.value)}
              placeholder="e.g. Gravitation, Photosynthesis, Integrals"
              className="hud-input w-full rounded-xl px-3 py-2"
            />
          </Field>
          <Field label="Difficulty">
            <div className="flex gap-2">
              {["easy", "medium", "hard"].map((d) => (
                <Chip key={d} active={d === difficulty} onClick={() => setDifficulty(d)}>{d}</Chip>
              ))}
            </div>
          </Field>
          <Field label="Language">
            <select
              value={language}
              onChange={(e) => setLanguage(e.target.value)}
              className="hud-input w-full rounded-xl px-3 py-2"
            >
              {LANGUAGES.filter((l) => l.id !== "auto").map((l) => (
                <option key={l.id} value={l.id}>{l.label}{l.id !== "en" ? ` (${l.name})` : ""}</option>
              ))}
            </select>
          </Field>
          <Field label="Number of questions">
            <div className="flex gap-2">
              {[5, 10].map((n) => (
                <Chip key={n} active={n === count} onClick={() => setCount(n)}>{n}</Chip>
              ))}
            </div>
          </Field>
          {error && <p className="text-sm text-rose-400">{error}</p>}
          <button
            type="submit"
            disabled={!topic.trim() || loading}
            className="hud-btn-solid hud-mono w-full rounded-xl py-3 uppercase disabled:opacity-50"
          >
            {loading ? "Guru is preparing your questions…" : "Start practice"}
          </button>
        </form>
      ) : (
        <div className="space-y-4 p-4">
          {submitted && (
            <div className="hud-panel hud-mono rounded-xl p-3 text-center font-semibold uppercase text-cyan-300">
              Score: {score} / {questions.length}
            </div>
          )}
          {questions.map((q, qi) => (
            <section key={qi} className="hud-panel hud-in rounded-2xl p-4">
              <div className="mb-3 font-medium"><Markdown>{`${qi + 1}. ${q.question}`}</Markdown></div>
              <div className="space-y-2">
                {q.options.map((opt, oi) => {
                  const chosen = picked[qi] === oi;
                  const style = submitted
                    ? oi === q.answer
                      ? "border-emerald-400 bg-emerald-400/15"
                      : chosen
                        ? "border-rose-400 bg-rose-400/15"
                        : "border-[var(--hud-line)]"
                    : chosen
                      ? "border-cyan-300 bg-cyan-400/20"
                      : "border-[var(--hud-line)]";
                  return (
                    <button
                      key={oi}
                      type="button"
                      disabled={submitted}
                      onClick={() => setPicked((p) => p.map((v, i) => (i === qi ? oi : v)))}
                      className={`flex w-full gap-2 rounded-xl border px-3 py-2 text-left text-[15px] ${style}`}
                    >
                      <span className="font-semibold">{"ABCD"[oi]}.</span>
                      <span className="min-w-0 flex-1"><Markdown>{opt}</Markdown></span>
                    </button>
                  );
                })}
              </div>
              {submitted && (
                <div className="mt-3 rounded-xl bg-cyan-400/10 p-3 text-sm">
                  <b>{picked[qi] === q.answer ? "✅ Correct. " : `❌ Answer: ${"ABCD"[q.answer]}. `}</b>
                  <Markdown>{q.explanation}</Markdown>
                </div>
              )}
            </section>
          ))}
          {!submitted ? (
            <button
              onClick={() => setSubmitted(true)}
              disabled={!allAnswered}
              className="hud-btn-solid hud-mono w-full rounded-xl py-3 uppercase disabled:opacity-50"
            >
              {allAnswered ? "Submit answers" : "Answer all questions to submit"}
            </button>
          ) : (
            <button onClick={() => setQuestions(null)} className="hud-btn-solid hud-mono w-full rounded-xl py-3 uppercase">
              New practice set
            </button>
          )}
        </div>
      )}
      <p className="mt-2 text-center text-[11px] text-[var(--hud-dim)]">AI questions can be wrong. Verify with your textbook.</p>
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <p className="hud-mono mb-1 text-xs uppercase text-cyan-400">{label}</p>
      {children}
    </div>
  );
}

function Chip({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`rounded-full border px-4 py-1.5 text-sm capitalize ${
        active ? "border-cyan-300 bg-cyan-400 font-semibold text-[#02121a] shadow-[0_0_12px_rgba(34,211,238,0.5)]" : "border-[var(--hud-line)] bg-cyan-400/5 text-cyan-100"
      }`}
    >
      {children}
    </button>
  );
}
