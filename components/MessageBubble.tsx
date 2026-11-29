"use client";

// One chat bubble. Guru's replies are Markdown + LaTeX; the student's are plain text.

import Markdown from "./Markdown";
import { SpeakerIcon, StopIcon } from "./icons";

export type Message = { role: "user" | "assistant"; content: string };

export default function MessageBubble({
  message,
  onSpeak,
  speaking = false,
}: {
  message: Message;
  onSpeak?: () => void; // Guru messages only: read this answer aloud
  speaking?: boolean;
}) {
  const isUser = message.role === "user";
  return (
    <div className={`hud-in flex ${isUser ? "justify-end" : "justify-start"}`}>
      <div
        className={`max-w-[90%] px-3.5 py-2.5 text-[15px] leading-relaxed ${
          isUser
            ? "whitespace-pre-wrap rounded-2xl rounded-br-sm bg-sky-500/25 text-sky-50"
            : "hud-panel rounded-2xl rounded-bl-sm text-[var(--text)]"
        }`}
      >
        {!isUser && <p className="mb-1 text-[11px] font-medium text-sky-300">Guru</p>}
        {isUser ? message.content : <Markdown>{message.content}</Markdown>}
        {!isUser && onSpeak && (
          <button
            type="button"
            onClick={onSpeak}
            aria-label={speaking ? "Stop reading" : "Read this answer aloud"}
            className="hud-btn mt-2 inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs"
          >
            {speaking ? <StopIcon size={13} /> : <SpeakerIcon size={14} />}
            {speaking ? "Stop" : "Listen"}
          </button>
        )}
      </div>
    </div>
  );
}
