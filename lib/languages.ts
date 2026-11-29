// Languages Guru can reply in. "auto" = match whatever language the student writes in.
// `whisper` is the code for speech-to-text (Groq Whisper supports all of these).

export const LANGUAGES = [
  { id: "auto", label: "Auto", name: "", whisper: "" },
  { id: "en", label: "English", name: "English", whisper: "en" },
  { id: "te", label: "తెలుగు", name: "Telugu", whisper: "te" },
  { id: "hi", label: "हिन्दी", name: "Hindi", whisper: "hi" },
  { id: "ta", label: "தமிழ்", name: "Tamil", whisper: "ta" },
  { id: "kn", label: "ಕನ್ನಡ", name: "Kannada", whisper: "kn" },
  { id: "ml", label: "മലയാളം", name: "Malayalam", whisper: "ml" },
  { id: "mr", label: "मराठी", name: "Marathi", whisper: "mr" },
  { id: "bn", label: "বাংলা", name: "Bengali", whisper: "bn" },
  { id: "gu", label: "ગુજરાતી", name: "Gujarati", whisper: "gu" },
  { id: "ur", label: "اردو", name: "Urdu", whisper: "ur" },
] as const;

export type LanguageId = (typeof LANGUAGES)[number]["id"];

export function isLanguageId(x: unknown): x is LanguageId {
  return LANGUAGES.some((l) => l.id === x);
}

// Language codes accepted by the voice route (everything except "auto").
export const WHISPER_CODES: string[] = LANGUAGES.filter((l) => l.whisper).map((l) => l.whisper);

// Sentence added to the system prompt (chat and MCQs).
export function languageInstruction(id: LanguageId): string {
  const lang = LANGUAGES.find((l) => l.id === id);
  if (!lang || lang.id === "auto") {
    return (
      " Automatically use the language the student is using. Listen to (or read) the language of EACH message and reply in that same language: " +
      "English, Telugu, Hindi, Tamil, Kannada, Malayalam, Marathi, Bengali, Gujarati, Urdu, or a mix like Hinglish or Tenglish, matching their style. " +
      "If they switch language, switch with them immediately, even in the middle of the conversation, and do not stay in the previous language. " +
      "Never ask which language they prefer. Keep key science terms in English alongside the local word."
    );
  }
  if (lang.id === "en") return " Reply in simple English, even if the student writes in another language.";
  return (
    ` Reply in ${lang.name}, written in its own script, even if the student writes in another language. ` +
    "Keep scientific terms, symbols, formulas and units in English, and put the English term in brackets the first time " +
    "(for example the local word followed by (photosynthesis)), so the student can match exam papers."
  );
}
