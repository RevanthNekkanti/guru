// Gemini voices Guru can use (both Live talk mode and normal spoken answers).
// All were tested to sound like Indian English when speaking English; Telugu, Hindi etc. are spoken natively.

export const VOICES = [
  { id: "Aoede", label: "Aoede · female" },
  { id: "Fenrir", label: "Fenrir · male" },
  { id: "Puck", label: "Puck · male" },
  { id: "Charon", label: "Charon · male (deeper)" },
  { id: "Orus", label: "Orus · male" },
  { id: "Kore", label: "Kore · female" },
] as const;

export type VoiceId = (typeof VOICES)[number]["id"];
export const DEFAULT_VOICE: VoiceId = "Aoede";

export function isVoiceId(x: unknown): x is VoiceId {
  return VOICES.some((v) => v.id === x);
}
