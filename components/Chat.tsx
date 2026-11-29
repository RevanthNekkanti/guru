"use client";

// Guru's main screen, in the style of the Gemini Live / ChatGPT voice screens:
//   - Voice view (default): a big living orb, a status line, captions of what was just said, and three round buttons
//     (keyboard, mic / end, settings). Everything else is in the settings sheet.
//   - Text view: the full conversation and a message box, for typing.
// Guests chat from React state only. Logged-in students also get chats saved by the server.

import { useEffect, useRef, useState } from "react";
import type { Session } from "@supabase/supabase-js";
import MessageBubble, { type Message } from "./MessageBubble";
import AuthPanel from "./AuthPanel";
import MicButton from "./MicButton";
import Orb, { type OrbState } from "./Orb";
import HistoryPanel from "./HistoryPanel";
import SettingsSheet from "./SettingsSheet";
import { BackIcon, KeyboardIcon, MicIcon, SendIcon, SettingsIcon, StopIcon } from "./icons";
import { getBrowserSupabase } from "@/lib/supabase/client";
import { DEFAULT_BOARD, isBoardId, type BoardId } from "@/lib/boards";
import { isLanguageId, type LanguageId } from "@/lib/languages";
import { cleanForSpeech, fetchSpokenScript, speak, stopSpeaking, unlockAudio } from "@/lib/speech";
import { LiveTalk, type LiveState } from "@/lib/liveClient";
import { DEFAULT_VOICE, isVoiceId, type VoiceId } from "@/lib/voices";

export default function Chat() {
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState("");
  const [streaming, setStreaming] = useState(false); // true while a reply is coming in
  const [waiting, setWaiting] = useState(false); // true until the first chunk arrives
  const [session, setSession] = useState<Session | null>(null);
  const [chatId, setChatId] = useState<string | undefined>();
  const [board, setBoard] = useState<BoardId>(DEFAULT_BOARD);
  const [view, setView] = useState<"voice" | "text">("voice");
  const [sheet, setSheet] = useState(false); // settings sheet open
  const [panel, setPanel] = useState<"auth" | "history" | null>(null);
  const [language, setLanguage] = useState<LanguageId>("auto"); // Guru's reply language + voice language
  const [voiceError, setVoiceError] = useState("");
  const [recording, setRecording] = useState(false); // mic is on
  const [speakOn, setSpeakOn] = useState(false); // read every typed answer aloud
  const [voice, setVoice] = useState<VoiceId>(DEFAULT_VOICE); // which Gemini voice Guru uses
  const [handsFree, setHandsFree] = useState(false); // fallback voice conversation: listen -> answer -> speak -> listen...
  const [speakingIdx, setSpeakingIdx] = useState(-1); // which message Guru is reading aloud (-1 = none)
  const [listenSignal, setListenSignal] = useState(0); // bump = "start listening now"
  const speaking = speakingIdx >= 0;
  const [live, setLive] = useState<LiveState | null>(null); // Gemini Live voice session (null = not in a live call)
  const orbState: OrbState = live
    ? live === "listening"
      ? "listening"
      : live === "speaking"
        ? "speaking"
        : "thinking"
    : recording
      ? "listening"
      : waiting
        ? "thinking"
        : streaming || speaking
          ? "speaking"
          : "idle";
  const active = !!live || handsFree; // a voice conversation is running
  const handsFreeRef = useRef(false); // the speech callbacks run later, so they read this
  handsFreeRef.current = handsFree;
  const prepRef = useRef(0); // bumped whenever speech is stopped, so a half-prepared answer is dropped
  const liveRef = useRef<LiveTalk | null>(null);
  const liveUserIdx = useRef(-1); // position of the bubble holding what the student is saying now
  const liveGuruIdx = useRef(-1); // ...and what Guru is saying now
  const orbEl = useRef<HTMLDivElement>(null); // the big orb: we set its --lvl from the voice loudness
  const bottomRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  // Remember the choices between visits.
  useEffect(() => {
    const saved = localStorage.getItem("guru-board");
    if (isBoardId(saved)) setBoard(saved);
    const lang = localStorage.getItem("guru-language");
    if (isLanguageId(lang)) setLanguage(lang);
    setSpeakOn(localStorage.getItem("guru-speak") === "1");
    const savedVoice = localStorage.getItem("guru-voice");
    if (isVoiceId(savedVoice)) setVoice(savedVoice);
    return () => {
      stopAllSpeech(); // stop talking if the page closes
      liveRef.current?.stop();
    };
  }, []);

  // Keep `session` in sync with Supabase login state.
  useEffect(() => {
    const supabase = getBrowserSupabase();
    if (!supabase) return;
    supabase.auth.getSession().then(({ data }) => setSession(data.session));
    const { data } = supabase.auth.onAuthStateChange((_event, s) => setSession(s));
    return () => data.subscription.unsubscribe();
  }, []);

  // Auto-scroll the text view whenever messages change (including each streamed chunk).
  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages, waiting, view]);

  // Settings (each one is also saved in the browser)
  const changeBoard = (b: BoardId) => (setBoard(b), localStorage.setItem("guru-board", b));
  const changeLanguage = (l: LanguageId) => (setLanguage(l), localStorage.setItem("guru-language", l));
  const changeVoice = (v: VoiceId) => (setVoice(v), localStorage.setItem("guru-voice", v));
  const changeSpeak = (on: boolean) => {
    setSpeakOn(on);
    localStorage.setItem("guru-speak", on ? "1" : "0");
    if (!on) stopAllSpeech();
    else unlockAudio();
  };

  // Read one Guru message aloud. When it finishes on its own in hands-free mode, start listening again.
  // `convert` = the text is a written answer: rewrite it as natural speech first (a teacher talking, not reading).
  // Answers that were already written for voice (Talk mode) are spoken as they are.
  async function speakMessage(text: string, idx: number, convert = false) {
    const ticket = ++prepRef.current;
    let toSay = text;
    if (convert) {
      setSpeakingIdx(idx); // shows the orb as busy while the spoken version is prepared
      toSay = (await fetchSpokenScript(text)) || text;
      if (ticket !== prepRef.current) return; // the student stopped it, or started something else
    }
    speak(
      toSay,
      language,
      {
        onStart: () => setSpeakingIdx(idx),
        onEnd: (reason) => {
          setSpeakingIdx(-1);
          if (reason === "done" && handsFreeRef.current) setListenSignal((n) => n + 1);
        },
        onNotice: setVoiceError,
      },
      voice
    );
  }

  // Live voice: the text of each spoken turn is added to the conversation as it arrives.
  function addLiveText(role: "user" | "assistant", delta: string) {
    const ref = role === "user" ? liveUserIdx : liveGuruIdx;
    setMessages((prev) => {
      if (ref.current >= 0 && prev[ref.current]?.role === role) {
        const copy = [...prev];
        copy[ref.current] = { role, content: copy[ref.current].content + delta };
        return copy;
      }
      ref.current = prev.length;
      return [...prev, { role, content: delta.trimStart() }];
    });
  }

  function endLive() {
    liveRef.current?.stop();
    liveRef.current = null;
    setLive(null);
    orbEl.current?.style.setProperty("--lvl", "0");
  }

  // Returns true if the live call started. If not, the caller falls back to the standard voice mode.
  async function startLive(): Promise<boolean> {
    const talk = new LiveTalk({
      onState: setLive,
      onUserText: (d) => addLiveText("user", d),
      onGuruText: (d) => addLiveText("assistant", d),
      onTurnEnd: () => {
        liveUserIdx.current = -1;
        liveGuruIdx.current = -1;
      },
      onClose: (reason) => {
        liveRef.current = null;
        setLive(null);
        setVoiceError(reason);
      },
      onLevel: (v) => orbEl.current?.style.setProperty("--lvl", v.toFixed(2)), // the orb swells with the voice
    });
    liveRef.current = talk;
    liveUserIdx.current = -1;
    liveGuruIdx.current = -1;
    setLive("connecting");
    try {
      await talk.start({ board, language, voice, authToken: session?.access_token });
      return true;
    } catch (e) {
      endLive();
      setVoiceError(`${e instanceof Error ? e.message : "Live voice failed."} Using standard voice mode instead.`);
      return false;
    }
  }

  // The big mic button: start a voice conversation, or end it.
  async function toggleTalk() {
    if (live) return endLive(); // tapping again ends the live call
    if (handsFree) {
      setHandsFree(false);
      stopAllSpeech();
      return;
    }
    if (speaking) return stopAllSpeech(); // Guru is reading an answer: first tap just stops it
    unlockAudio(); // allowed because this runs inside a tap
    setVoiceError("");
    stopAllSpeech();
    if (await startLive()) return; // live voice (Gemini native audio)
    // Fallback: listen -> answer -> speak loop using our own pipeline
    setHandsFree(true);
    setListenSignal((n) => n + 1);
  }

  function stopAllSpeech() {
    prepRef.current++;
    stopSpeaking();
    setSpeakingIdx(-1);
  }

  function openText() {
    endLive();
    setHandsFree(false);
    stopAllSpeech();
    setVoiceError("");
    setView("text");
  }

  function newChat() {
    endLive();
    setHandsFree(false);
    stopAllSpeech();
    setMessages([]);
    setChatId(undefined);
    setPanel(null);
    setSheet(false);
  }

  async function openChat(id: string) {
    setPanel(null);
    const { data } = await getBrowserSupabase()!.from("messages").select("role, content").eq("chat_id", id).order("id");
    setMessages((data as Message[]) ?? []);
    setChatId(id);
  }

  async function send(override?: string) {
    const text = (override ?? input).trim();
    if (!text || streaming) return;
    unlockAudio(); // lets Guru's voice play (browsers need a tap first)
    stopAllSpeech();

    const history: Message[] = [...messages, { role: "user", content: text }];
    // Add the student's message plus an empty Guru bubble that we fill as chunks arrive.
    setMessages([...history, { role: "assistant", content: "" }]);
    setInput("");
    setStreaming(true);
    setWaiting(true);

    const replyIdx = history.length; // position of Guru's answer in the list
    let ok = false;
    let finalReply = "";

    // Replace the text of the last (Guru) bubble.
    const setReply = (content: string) =>
      setMessages((prev) => [...prev.slice(0, -1), { role: "assistant", content }]);

    try {
      const headers: Record<string, string> = { "Content-Type": "application/json" };
      if (session) headers.Authorization = `Bearer ${session.access_token}`;
      const res = await fetch("/api/chat", {
        method: "POST",
        headers,
        body: JSON.stringify({ messages: history, board, language, voice: handsFree, chatId }),
      });
      ok = res.ok;
      if (!res.body) throw new Error("No response body");
      const newId = res.headers.get("X-Chat-Id");
      if (newId) setChatId(newId);

      // Read the streamed text piece by piece.
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let reply = "";
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        reply += decoder.decode(value, { stream: true });
        setWaiting(false);
        setReply(reply);
      }
      if (!reply) setReply("Sorry, I couldn't get an answer. Please try again.");
      finalReply = reply;
    } catch {
      setReply("⚠️ Network problem. Please check your connection and try again.");
    } finally {
      setWaiting(false);
      setStreaming(false);
      if (!handsFree) inputRef.current?.focus();
      // Don't read error messages aloud ("⚠️ Sorry, Guru is having trouble...").
      if (ok && finalReply && !finalReply.includes("⚠️") && (speakOn || handsFree)) void speakMessage(finalReply, replyIdx, !handsFree);
      else if (handsFree) {
        setHandsFree(false); // something went wrong: don't keep looping
        if (!ok) setVoiceError("The voice conversation paused because of an error. Tap the mic to try again.");
      }
    }
  }

  // ---------- what to show ----------
  const status =
    live === "connecting"
      ? "Connecting…"
      : orbState === "listening"
        ? "Listening…"
        : orbState === "thinking"
          ? "Thinking…"
          : orbState === "speaking"
            ? "Speaking…"
            : messages.length
              ? "Tap the mic to continue"
              : "Tap the mic to start talking";

  const lastGuru = [...messages].reverse().find((m) => m.role === "assistant" && m.content);
  const lastUser = [...messages].reverse().find((m) => m.role === "user");
  const caption = lastGuru ? cleanForSpeech(lastGuru.content) : "";
  const captionShown = caption.length > 260 ? "…" + caption.slice(-260) : caption;

  const sheetEl = sheet && (
    <SettingsSheet
      session={session}
      board={board}
      language={language}
      voice={voice}
      speakOn={speakOn}
      onBoard={changeBoard}
      onLanguage={changeLanguage}
      onVoice={changeVoice}
      onSpeakOn={changeSpeak}
      onAccount={() => (setSheet(false), setPanel("auth"))}
      onHistory={() => (setSheet(false), setPanel("history"))}
      onNewChat={newChat}
      onClose={() => setSheet(false)}
    />
  );
  const panels = (
    <>
      {panel === "auth" && <AuthPanel session={session} onClose={() => setPanel(null)} />}
      {panel === "history" && <HistoryPanel onSelect={openChat} onNew={newChat} onClose={() => setPanel(null)} />}
    </>
  );

  // ================= TEXT VIEW =================
  if (view === "text") {
    return (
      <div className="mx-auto flex h-dvh w-full max-w-2xl flex-col">
        <header className="flex items-center gap-3 border-b border-[var(--line)] px-3 py-3">
          <button onClick={() => setView("voice")} aria-label="Back to voice" className="round-btn !h-10 !w-10">
            <BackIcon size={20} />
          </button>
          <Orb state={orbState} size={28} />
          <span className="flex-1 text-base font-medium">Guru</span>
          <button onClick={() => setSheet(true)} aria-label="Settings" className="round-btn !h-10 !w-10">
            <SettingsIcon size={20} />
          </button>
        </header>

        <main className="flex-1 space-y-3 overflow-y-auto px-3 py-4">
          {messages.length === 0 && (
            <p className="mt-10 text-center text-sm text-[var(--dim)]">Type a Physics, Chemistry, Botany, Zoology or Maths doubt.</p>
          )}
          {messages.map((m, i) =>
            // Hide the empty Guru bubble while we show "thinking…"
            m.role === "assistant" && m.content === "" ? null : (
              <MessageBubble
                key={i}
                message={m}
                speaking={speakingIdx === i}
                onSpeak={
                  m.role === "assistant" && !(streaming && i === messages.length - 1)
                    ? () => {
                        unlockAudio();
                        if (speakingIdx === i) stopAllSpeech();
                        else void speakMessage(m.content, i, true);
                      }
                    : undefined
                }
              />
            )
          )}
          {waiting && (
            <p className="px-1 text-sm text-[var(--dim)]">
              Guru is thinking<span className="hud-dot">.</span>
              <span className="hud-dot">.</span>
              <span className="hud-dot">.</span>
            </p>
          )}
          <div ref={bottomRef} />
        </main>

        <footer className="px-3 pb-3 pt-2">
          {voiceError && <p className="mb-2 text-xs text-rose-400">{voiceError}</p>}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void send();
            }}
            className="flex items-end gap-2"
          >
            <MicButton
              language={language}
              disabled={streaming}
              onError={setVoiceError}
              onRecording={(r) => {
                setRecording(r);
                if (r) stopAllSpeech();
              }}
              onText={(t) => {
                setVoiceError("");
                setInput((prev) => (prev ? `${prev} ${t}` : t).slice(0, 2000)); // dictation: let the student check it first
                inputRef.current?.focus();
              }}
            />
            <textarea
              ref={inputRef}
              value={input}
              rows={1}
              maxLength={2000}
              disabled={streaming}
              placeholder="Type your doubt…"
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                // Enter sends; Shift+Enter makes a new line.
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  void send();
                }
              }}
              className="hud-input max-h-32 flex-1 resize-none rounded-2xl px-4 py-2.5 text-[15px] disabled:opacity-60"
            />
            <button
              type="submit"
              disabled={streaming || !input.trim()}
              aria-label="Send"
              className="round-btn primary !h-11 !w-11 disabled:opacity-40"
            >
              <SendIcon size={20} />
            </button>
          </form>
          <p className="mt-2 text-center text-[11px] text-[var(--dim)]">AI answers can be wrong. Verify with your textbook.</p>
        </footer>
        {sheetEl}
        {panels}
      </div>
    );
  }

  // ================= VOICE VIEW =================
  return (
    <div className="mx-auto flex h-dvh w-full max-w-2xl flex-col">
      <header className="px-6 pt-5">
        <span className="text-sm font-medium tracking-wide text-[var(--dim)]">Guru</span>
      </header>

      <main className="flex flex-1 flex-col items-center justify-center gap-7 px-6 text-center">
        <button onClick={toggleTalk} aria-label={active ? "End conversation" : "Start talking"} className="rounded-full">
          <Orb innerRef={orbEl} state={orbState} size="min(62vw, 280px)" />
        </button>

        <p className="text-sm text-[var(--dim)]" aria-live="polite">
          {status}
        </p>

        <div className="min-h-[7.5rem] max-w-md">
          {messages.length === 0 ? (
            <p className="text-2xl font-light leading-snug text-[var(--text)]">Hi, I&apos;m Guru. What shall we learn today?</p>
          ) : (
            <>
              {lastUser && (
                <p className="mb-2 line-clamp-2 text-sm italic text-[var(--dim)]">&ldquo;{lastUser.content.slice(0, 140)}&rdquo;</p>
              )}
              {captionShown && <p className="text-lg leading-relaxed text-[var(--text)]">{captionShown}</p>}
            </>
          )}
        </div>
      </main>

      {voiceError && <p className="px-6 pb-2 text-center text-xs text-rose-400">{voiceError}</p>}

      <footer className="px-6 pb-6">
        <div className="flex items-center justify-center gap-6">
          <button onClick={openText} aria-label="Type instead" className="round-btn">
            <KeyboardIcon />
          </button>
          <button
            onClick={toggleTalk}
            aria-label={active || speaking ? "Stop" : "Start talking"}
            className={`round-btn primary ${active ? "end" : ""}`}
          >
            {active || speaking ? <StopIcon size={26} /> : <MicIcon size={30} />}
          </button>
          <button onClick={() => setSheet(true)} aria-label="Settings" className="round-btn">
            <SettingsIcon />
          </button>
        </div>
        <p className="mt-4 text-center text-[11px] text-[var(--dim)]">AI answers can be wrong. Verify with your textbook.</p>
      </footer>

      {/* The fallback voice mode (used only if live voice can't start) listens through this hidden mic. */}
      <div className="hidden">
        <MicButton
          language={language}
          handsFree={handsFree}
          listenSignal={listenSignal}
          onError={setVoiceError}
          onRecording={(r) => {
            setRecording(r);
            if (r) stopAllSpeech(); // talking over Guru interrupts it
          }}
          onNoSpeech={() => {
            setHandsFree(false);
            setVoiceError("I didn't hear anything, so I paused. Tap the mic to continue.");
          }}
          onText={(t) => {
            setVoiceError("");
            void send(t); // hands-free: send what you said right away
          }}
        />
      </div>
      {sheetEl}
      {panels}
    </div>
  );
}
