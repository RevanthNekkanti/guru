"use client";

// The settings sheet that slides up from the bottom. All the choices that used to clutter the main screen live here:
// account, history, board, language, voice and extras. The main screen stays clean (just the orb and the mic).

import type { Session } from "@supabase/supabase-js";
import { BOARDS, type BoardId } from "@/lib/boards";
import { LANGUAGES, type LanguageId } from "@/lib/languages";
import { VOICES, type VoiceId } from "@/lib/voices";
import { CloseIcon } from "./icons";

type Props = {
  session: Session | null;
  board: BoardId;
  language: LanguageId;
  voice: VoiceId;
  speakOn: boolean;
  onBoard: (b: BoardId) => void;
  onLanguage: (l: LanguageId) => void;
  onVoice: (v: VoiceId) => void;
  onSpeakOn: (on: boolean) => void;
  onAccount: () => void;
  onHistory: () => void;
  onNewChat: () => void;
  onClose: () => void;
};

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 block text-xs text-[var(--dim)]">{label}</span>
      {children}
    </label>
  );
}

const selectClass = "hud-input w-full rounded-xl px-3 py-2.5 text-[15px]";

export default function SettingsSheet(p: Props) {
  return (
    <div className="fixed inset-0 z-30 flex items-end justify-center bg-black/60" onClick={p.onClose}>
      <div
        className="sheet-up max-h-[88dvh] w-full max-w-2xl overflow-y-auto rounded-t-3xl border border-[var(--line)] bg-[#0d1219] p-5 pb-8"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-lg font-semibold">Settings</h2>
          <button onClick={p.onClose} aria-label="Close settings" className="round-btn !h-10 !w-10">
            <CloseIcon size={20} />
          </button>
        </div>

        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-2">
            <button onClick={p.onAccount} className="hud-btn rounded-xl px-3 py-3 text-left text-sm">
              <span className="block text-xs text-[var(--dim)]">Account</span>
              <span className="block truncate font-medium">{p.session ? p.session.user.email : "Log in"}</span>
            </button>
            <button onClick={p.onNewChat} className="hud-btn rounded-xl px-3 py-3 text-left text-sm">
              <span className="block text-xs text-[var(--dim)]">Conversation</span>
              <span className="block font-medium">New chat</span>
            </button>
            {p.session && (
              <button onClick={p.onHistory} className="hud-btn rounded-xl px-3 py-3 text-left text-sm">
                <span className="block text-xs text-[var(--dim)]">Saved chats</span>
                <span className="block font-medium">History</span>
              </button>
            )}
            <a href="/practice" className="hud-btn rounded-xl px-3 py-3 text-left text-sm">
              <span className="block text-xs text-[var(--dim)]">Test yourself</span>
              <span className="block font-medium">Practice MCQs</span>
            </a>
          </div>

          <Row label="Your board">
            <select value={p.board} onChange={(e) => p.onBoard(e.target.value as BoardId)} className={selectClass}>
              {BOARDS.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.label}
                </option>
              ))}
            </select>
          </Row>

          <Row label="Language">
            <select value={p.language} onChange={(e) => p.onLanguage(e.target.value as LanguageId)} className={selectClass}>
              {LANGUAGES.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.id === "auto" ? "Auto (follows my voice)" : l.label}
                </option>
              ))}
            </select>
          </Row>

          <Row label="Guru's voice">
            <select value={p.voice} onChange={(e) => p.onVoice(e.target.value as VoiceId)} className={selectClass}>
              {VOICES.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.label}
                </option>
              ))}
            </select>
          </Row>

          <button
            type="button"
            role="switch"
            aria-checked={p.speakOn}
            onClick={() => p.onSpeakOn(!p.speakOn)}
            className="hud-btn flex w-full items-center justify-between rounded-xl px-3 py-3 text-left text-sm"
          >
            <span>
              <span className="block font-medium">Read typed answers aloud</span>
              <span className="block text-xs text-[var(--dim)]">Guru explains them in spoken words</span>
            </span>
            <span className={`relative h-6 w-11 shrink-0 rounded-full transition-colors ${p.speakOn ? "bg-sky-400" : "bg-white/20"}`}>
              <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white transition-all ${p.speakOn ? "left-[22px]" : "left-0.5"}`} />
            </span>
          </button>
        </div>
      </div>
    </div>
  );
}
