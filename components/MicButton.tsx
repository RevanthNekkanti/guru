"use client";

// Mic button. Two ways to use it:
//  - Tap to start, tap again to stop (normal mode).
//  - Hands-free: the parent bumps `listenSignal` to start listening automatically, and we stop
//    ourselves after the student pauses speaking (silence detection).
// Audio goes to /api/voice (Groq Whisper) and the transcript comes back through onText.

import { useEffect, useRef, useState } from "react";
import { MicIcon, StopIcon } from "./icons";

const MAX_SECONDS = 60;
const HANDS_FREE_MAX_SECONDS = 30;
const SILENCE_AFTER_SPEECH_MS = 1500; // stop this long after the student stops talking
const GIVE_UP_IF_NO_SPEECH_MS = 9000; // nobody spoke at all

export default function MicButton({
  language,
  disabled,
  handsFree = false,
  listenSignal = 0,
  onText,
  onError,
  onRecording,
  onNoSpeech,
}: {
  language: string; // a language id from lib/languages.ts ("auto" lets Whisper detect it)
  disabled?: boolean;
  handsFree?: boolean; // stop automatically when the student goes quiet
  listenSignal?: number; // changing this number (above 0) starts listening
  onText: (text: string) => void;
  onError: (message: string) => void;
  onRecording?: (recording: boolean) => void; // lets the screen turn the orb red while the mic is on
  onNoSpeech?: () => void; // hands-free: nobody spoke
}) {
  const [state, setState] = useState<"idle" | "recording" | "sending">("idle");
  const recorder = useRef<MediaRecorder | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const vad = useRef<ReturnType<typeof setInterval> | undefined>(undefined);

  // Always call the newest versions of the parent's functions. (Recording callbacks run later,
  // and an old copy would see an old conversation.)
  const latest = useRef({ onText, onError, onRecording, onNoSpeech, language, handsFree });
  latest.current = { onText, onError, onRecording, onNoSpeech, language, handsFree };
  const stateRef = useRef(state);
  stateRef.current = state;

  async function start() {
    const { onError } = latest.current;
    // Browsers only allow the microphone on https:// pages or on localhost.
    if (!window.isSecureContext) {
      return onError(
        `Microphone is blocked on ${window.location.origin} (not secure). Open http://localhost:3000 on this computer, or use an https:// link.`
      );
    }
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      return onError("This browser can't record audio. Try Chrome or Safari, or type your doubt.");
    }
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    } catch (e) {
      const name = e instanceof DOMException ? e.name : "";
      return onError(
        name === "NotFoundError"
          ? "No microphone found. Plug one in or check your device settings."
          : name === "NotReadableError"
            ? "The microphone is being used by another app. Close it and try again."
            : "Microphone permission was blocked. Click the 🔒 icon in the address bar, allow Microphone, then try again."
      );
    }

    // Pick a format this browser can record (Chrome/Android: webm, Safari/iPhone: mp4).
    const mimeType = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg;codecs=opus"].find((t) =>
      MediaRecorder.isTypeSupported(t)
    );
    const rec = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
    const startedAt = Date.now();
    const wasHandsFree = latest.current.handsFree;
    const chunks: Blob[] = [];
    let heardSpeech = false;
    let audioCtx: AudioContext | undefined;

    // ----- silence detection (hands-free only) -----
    if (wasHandsFree) {
      try {
        audioCtx = new AudioContext();
        const analyser = audioCtx.createAnalyser();
        analyser.fftSize = 1024;
        audioCtx.createMediaStreamSource(stream).connect(analyser);
        const samples = new Uint8Array(analyser.fftSize);
        let lastLoud = Date.now();
        let noiseFloor = 0;
        vad.current = setInterval(() => {
          analyser.getByteTimeDomainData(samples);
          let sum = 0;
          for (const v of samples) sum += ((v - 128) / 128) ** 2;
          const level = Math.sqrt(sum / samples.length);
          const elapsed = Date.now() - startedAt;
          if (elapsed < 500) {
            noiseFloor = Math.max(noiseFloor, level); // measure background noise first
            return;
          }
          if (level > Math.max(0.03, noiseFloor * 2.5)) {
            heardSpeech = true;
            lastLoud = Date.now();
          }
          const quietFor = Date.now() - lastLoud;
          if (heardSpeech && quietFor > SILENCE_AFTER_SPEECH_MS) rec.state === "recording" && rec.stop();
          else if (!heardSpeech && elapsed > GIVE_UP_IF_NO_SPEECH_MS) rec.state === "recording" && rec.stop();
        }, 100);
      } catch {
        /* no silence detection: the max time limit below still stops it */
      }
    }

    rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    rec.onstop = async () => {
      stream.getTracks().forEach((t) => t.stop()); // turn the mic light off
      audioCtx?.close().catch(() => {});
      clearInterval(vad.current);
      clearTimeout(timer.current);
      latest.current.onRecording?.(false);

      if (wasHandsFree && !heardSpeech) {
        setState("idle");
        return latest.current.onNoSpeech?.();
      }
      if (Date.now() - startedAt < 1000) {
        setState("idle");
        return latest.current.onError("That was too short. Tap 🎤, speak, then tap ⏹.");
      }
      setState("sending");
      try {
        const blob = new Blob(chunks, { type: rec.mimeType || "audio/webm" });
        if (blob.size === 0) throw new Error("Nothing was recorded. Please try again.");
        const ext = blob.type.includes("mp4") ? "mp4" : blob.type.includes("ogg") ? "ogg" : "webm";
        const form = new FormData();
        form.append("audio", blob, `voice.${ext}`);
        form.append("language", latest.current.language);
        const res = await fetch("/api/voice", { method: "POST", body: form });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.text) throw new Error(data.error || `Voice server error (${res.status}). Check the terminal for details.`);
        latest.current.onText(data.text);
      } catch (e) {
        latest.current.onError(e instanceof Error ? e.message : "Voice failed. Please type your doubt.");
        if (wasHandsFree) latest.current.onNoSpeech?.(); // don't keep looping after an error
      } finally {
        setState("idle");
      }
    };
    rec.start();
    recorder.current = rec;
    setState("recording");
    latest.current.onRecording?.(true);
    timer.current = setTimeout(() => rec.state === "recording" && rec.stop(), (wasHandsFree ? HANDS_FREE_MAX_SECONDS : MAX_SECONDS) * 1000);
  }

  // Hands-free: the parent bumps listenSignal to say "listen now".
  useEffect(() => {
    if (listenSignal > 0 && stateRef.current === "idle") start();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [listenSignal]);

  // Stop everything if the button disappears.
  useEffect(
    () => () => {
      clearInterval(vad.current);
      clearTimeout(timer.current);
    },
    []
  );

  function toggle() {
    if (state === "recording") recorder.current?.stop();
    else if (state === "idle") start();
  }

  return (
    <button
      type="button"
      onClick={toggle}
      disabled={disabled || state === "sending"}
      aria-label={state === "recording" ? "Stop recording" : "Speak your doubt"}
      className={`round-btn !h-11 !w-11 shrink-0 disabled:opacity-50 ${
        state === "recording" ? "animate-pulse !bg-rose-500/30 !text-rose-200" : ""
      }`}
    >
      {state === "sending" ? "…" : state === "recording" ? <StopIcon size={18} /> : <MicIcon size={20} />}
    </button>
  );
}
