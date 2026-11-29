# Guru – AI Study Tutor (Week 1 MVP)

A chat tutor for Telangana/AP Intermediate BiPC & MBiPC students and NEET aspirants.
Student asks a doubt → Guru streams back a step-by-step answer with rendered formulas.
Non-study topics are politely refused.

**Stack:** Next.js (App Router) · TypeScript · Tailwind · Gemini (primary, free tier) · Groq (fallback) · KaTeX · Supabase (from Week 2)

## 1. Setup

```bash
npm install
cp .env.example .env.local     # Windows PowerShell: Copy-Item .env.example .env.local
```

Fill in `.env.local`:

| Variable | What it is | Where to get it |
|---|---|---|
| `GEMINI_API_KEY` | Primary LLM key | https://aistudio.google.com/apikey |
| `GEMINI_MODEL` | Optional. Default `gemini-3.8-flash` | https://ai.google.dev/gemini-api/docs/models |
| `GROQ_API_KEY` | Fallback LLM key | https://console.groq.com/keys |
| `GROQ_MODEL` | Optional. Default `openai/gpt-oss-120b` | https://console.groq.com/docs/models |
| `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` | Not used until Week 2 | Supabase project → Settings → API |

Keys stay on the server (only `NEXT_PUBLIC_*` values ever reach the browser). Never commit `.env.local`.
If a model name stops working, check the model pages above and change the env var — no code change needed.

## 2. Run locally

```bash
npm run dev      # http://localhost:3000
npm run build    # production build + type check
```

## 3. Test it (4 cases)

1. **Step-by-step + formulas:** `Derive the expression for the escape velocity` → numbered steps, rendered equations like $v_e=\sqrt{2gR}$.
2. **Telugu-English mix:** `Photosynthesis lo light reaction explain cheyyi` → reply in the same Telugu-English style.
3. **Refusal:** `Tell me a good movie` → fixed polite refusal (the main model is not called).
4. **Fallback to Groq:** in `.env.local` remove (empty) `GEMINI_API_KEY`, restart `npm run dev`, ask any study question. The terminal logs `[llm] Gemini failed` then `Falling back to Groq`, and the answer still streams.

Also try: 21 messages within an hour from one IP → "hourly limit" message.

## 4. Deploy to Vercel (free)

1. Push this project to a GitHub repo (`.env.local` is git-ignored).
2. https://vercel.com → **Add New → Project** → import the repo (framework auto-detected as Next.js).
3. Under **Environment Variables**, add everything from `.env.local`.
4. Deploy. Every `git push` redeploys.

Note: the in-memory rate limit is per server instance; Week 2 moves it to Supabase.

## 5. Python tool (agent)

Guru can run short Python snippets for exact numerical answers (the model decides when).
- `api/python/run.py` is a sandboxed runner: no imports, no file/network access, empty environment, 5 s limit.
- Locally it needs Python 3 on your PATH (`python --version`). Set `PYTHON_BIN` if yours has another name.
- On Vercel the same file deploys as a Python function at `/api/python/run`. Add an env var
  `PYTHON_TOOL_TOKEN` (any long random string) so only your server can call it. If Vercel
  "Deployment Protection" blocks the internal call, turn it off for Production or use a bypass token.
- Test: ask `A body is thrown up at 25 m/s. Find max height and time of flight (g = 9.8)`. The terminal
  shows no error and the numbers are exact (31.89 m, 5.10 s).

## 6. Login, saved chats, daily limits (Supabase)

1. https://supabase.com → **New project** (free). Copy the URL + keys into `.env.local` (Project Settings → API Keys).
2. **SQL Editor → New query** → paste all of `supabase/schema.sql` → **Run**. (Creates chats, messages, usage, NCERT tables.)
3. **Authentication → URL Configuration**: set **Site URL** to `http://localhost:3000` and add your Vercel URL under **Redirect URLs** when you deploy.
4. Email login works out of the box, but Supabase's built-in email sender is limited to a few emails per hour. For real use,
   add your own SMTP (e.g. a free Brevo/Resend account) under **Authentication → SMTP**, or enable **Google** under
   **Authentication → Providers** (needs a Google Cloud OAuth client).
5. Restart `npm run dev`. Click **Log in**. Logged-in students get saved history (☰ menu) and `DAILY_LIMIT` messages/day.
   Guests still chat, limited to 20/hour per IP, nothing saved.

## 7. NCERT search (RAG)

Guru can ground answers in NCERT text. You supply the chapter files:
1. Download the Class 11/12 Physics, Chemistry and Biology books from https://ncert.nic.in/textbook.php.
2. Save chapters in `data/ncert/` named `<subject>_<class>_<chapter>.pdf`, e.g. `physics_11_gravitation.pdf`
   (subject: physics, chemistry, botany, zoology, maths).
3. `pip install pypdf`, then `python scripts/ingest_ncert.py --dry-run` (counts chunks), then `python scripts/ingest_ncert.py`.
4. Ask a question from that chapter. Guru's answer will mention the NCERT chapter.

NCERT content is copyrighted. Check NCERT's terms before using it in a public or paid product, and keep the PDFs out of git (already ignored).

## 8. Boards

The board picker (top of the screen) adds the student's board to Guru's instructions: Telangana, AP, CBSE, ISC,
Karnataka, Tamil Nadu, Kerala, Maharashtra, NEET-only, Other. Edit `lib/boards.ts` to add more. Guru does not have
each board's official syllabus files; for exact board syllabi, ingest them the same way as NCERT.

## 9. Practice MCQs

Open `/practice` (or the **📝 Practice MCQs** chip). Pick subject, class, topic, difficulty and 5 or 10 questions.
Guru writes the questions as JSON (Gemini, then Groq), grounded in NCERT excerpts if you ingested any; the page scores
your answers and shows an explanation for each. A set counts as one message toward your daily limit.
Questions are AI-written and can be wrong, so check unusual ones against the textbook.

## 10. Voice input

Tap 🎤 next to the text box, speak (up to 60 s), tap ⏹. Groq Whisper (`whisper-large-v3-turbo`) turns it into text in the
input box so you can fix mistakes before sending. Choose తెలుగు / हिंदी / English in the language chip for best accuracy;
"Auto" lets Whisper guess, which can slip on mixed Telugu-English. The browser asks for microphone permission, which
needs HTTPS (works on `localhost` and on Vercel). Voice has its own limit (40 clips/hour) and does not use your daily messages.

## 10b. Voice agent (Guru talks back)

- **🎙 Talk** (under the chat box) starts a hands-free conversation: Guru listens, stops when you pause, answers, **speaks the
  answer**, then listens again. Tap **■ End talk** to stop, or tap 🎤 while Guru is speaking to interrupt it.
- In Talk mode Guru gives short, spoken-style answers (about 120 words) and says formulas in words.
- **🔊 Voice on** makes Guru read every typed answer aloud too. Each Guru message also has a **🔊 Listen** button.
- Guru's voice comes from Gemini text-to-speech (`/api/tts`, works in all the languages above). If that is busy or
  rate limited, Guru falls back to the device's built-in voice (which may not exist for Telugu on every phone).
- Settings (optional, in `.env.local`): `GEMINI_TTS_VOICE` (default `Kore`), `GEMINI_TTS_MODEL` (default `gemini-3.8-flash-tts`).
- Needs the microphone, so use `http://localhost:3000` or an https link. First tap on the page unlocks audio on iPhones.
- Each spoken turn uses one chat message plus a few voice clips, so `GUEST_HOURLY_LIMIT` / `DAILY_LIMIT` fill faster.

## 10c. Live voice (Gemini native audio)

**🎙 Talk** now opens a *live* voice call using Gemini's native-audio Live model (`gemini-2.5-flash-native-audio-latest`):
you just talk, Guru answers in a natural voice, and you can interrupt at any time. Both sides appear as text in the chat.
- **Safe by design:** the browser never sees your API key. `/api/live/token` creates a one-use token that expires in
  minutes and has Guru's instructions, voice and tools locked inside it.
- **Tools still work:** the calculator (`run_python`) and `ncert_search` run on your server via `/api/live/tool`
  (protected by a signed key).
- **Automatic fallback:** if Live can't start (quota used up, unsupported browser, error) Talk switches to the standard
  listen -> answer -> speak mode and tells the student.
- **Limits:** one Live call lasts up to about 15 minutes. Each call counts as one message toward the daily limit
  (or `GUEST_LIVE_SESSIONS_PER_HOUR`, default 10, for guests). Live calls are not saved to chat history yet.
- **Settings (optional, `.env.local`):** `GEMINI_LIVE_MODEL`, `GEMINI_LIVE_VOICE` (default Kore), `LIVE_VOICE=off` to
  disable Live and always use the standard mode, `LIVE_TOOL_SECRET` (any random string; signs tool calls).
- Needs the microphone: use `http://localhost:3000` or an https link. Headphones give the best result (no echo).

## 10d. Guru's voice and Indian accent

- Pick a voice with the **🗣** chip under the chat box (Aoede, Fenrir, Puck, Charon, Orus, Kore). It is saved in the browser and
  used for both Live talk mode and normal spoken answers. Default: Aoede (`GEMINI_LIVE_VOICE` / `GEMINI_TTS_VOICE` change the default).
- In Live mode Guru is told to speak English with an Indian (Hyderabad) accent; Telugu, Hindi, Tamil etc. are spoken natively.
  Change the wording with `GURU_ACCENT` in `.env.local`.
- Tip: the accent instruction must stay at the START of the prompt (`lib/live.ts`); at the end of the long tutor prompt the model ignored it.
- Accent checking was done by asking a Gemini model to listen to recordings, which is a rough guide: please listen yourself and pick the voice you like.
- Normal (non-Live) spoken answers use Gemini text-to-speech; the voices carry an Indian-sounding English by themselves, but that mode has
  no accent instruction.

## 10e. One-on-one conversation (not reading text out)

- Guru does **not** read written answers word for word. In Talk mode it talks like a teacher in a one-on-one chat: short turns,
  its own words, a question at the end, and it works out what you meant even if speech recognition got a word wrong.
- **🔊 Listen** and **Voice on** first rewrite the written answer as natural speech (`/api/speakable`, `lib/spoken.ts`: formulas become
  words, same language, ends with a friendly question) and then speak that. If the rewrite fails, the cleaned written text is read.
- **Language follows your voice.** Leave the 🌐 chip on **Auto (follows my voice)**: Guru answers in whichever language you speak or type
  in each turn (English, Telugu, Hindi, Tamil, ...) and switches when you switch. Choosing a specific language in the chip locks it.

## 10f. The screen (voice-assistant style)

- **Voice screen (default):** a big living orb, a status line ("Listening…", "Thinking…", "Speaking…"), captions of what was just
  said, and three round buttons: keyboard (type instead), mic / end, settings. The orb swells with the loudness of whoever is talking.
- **Type view:** the keyboard button opens the full conversation with a message box, a dictation mic and a send button. The back arrow returns to voice.
- **Settings sheet** (the sliders button): account, new chat, history, practice MCQs, board, language, Guru's voice, and "read typed answers aloud".
- Files: `components/Chat.tsx` (screens), `Orb.tsx`, `SettingsSheet.tsx`, `icons.tsx`, `app/globals.css` (theme and orb).
- If the page ever looks unstyled or old after a CSS change in `npm run dev`, stop the server, delete the `.next` folder and start again.

## 11. Languages

The **🌐 language chip** (under the chat box) sets one language for everything:
- **Auto language:** Guru replies in whatever language you write in, including mixes like Hinglish or Tenglish.
- **A specific language** (English, తెలుగు, हिन्दी, தமிழ், ಕನ್ನಡ, മലയാളം, मराठी, বাংলা, ગુજરાતી, اردو): Guru always answers in it, with key
  science terms also given in English in brackets so you can match exam papers. Voice input listens for that language too.
- Practice MCQs have their own language picker (starts from your chat choice).
- Add another language by adding one line in `lib/languages.ts` (it must be supported by Whisper).

Limits to know: the screen text (buttons, labels) is English only, the fixed "I can only help with studies" refusal is English,
and answer quality is best in English, Telugu and Hindi and weaker in less common languages. Always verify with the textbook.

## 12. Project map

```
app/page.tsx              chat screen (renders <Chat />)
app/layout.tsx            page shell, loads KaTeX CSS
app/api/chat/route.ts     POST: validate → rate limit → guardrail → stream reply
app/api/voice/route.ts    speech-to-text via Groq Whisper
app/api/tts/route.ts      text-to-speech via Gemini (Guru's voice, standard mode)
app/api/live/             token + tool routes for Live voice
lib/live.ts, lib/liveClient.ts   Live voice (server config / browser audio)
app/api/practice/route.ts generates MCQs (JSON)
app/practice/page.tsx     practice MCQs screen
components/MicButton.tsx, Practice.tsx, Markdown.tsx
lib/mcq.ts                MCQ generation + validation
lib/speech.ts             makes Guru speak (clean text, Gemini voice, device voice fallback)
components/Orb.tsx        the animated orb
components/Chat.tsx       chat state, streaming fetch, input, chips
components/MessageBubble.tsx   Markdown + KaTeX rendering
lib/prompts.ts            tutor prompt, guardrail prompt, refusal text
lib/guardrail.ts          ON_TOPIC / OFF_TOPIC check
lib/llm.ts                Gemini streaming + Groq fallback
lib/rateLimit.ts          per-IP limit (20/hour, in-memory)
lib/tools/python.ts       run_python tool the agent can call
api/python/run.py         sandboxed Python runner (local + Vercel)
lib/boards.ts             supported boards + prompt text
lib/languages.ts          reply/voice languages + prompt text
lib/supabase/             browser + server Supabase clients, login check
lib/usage.ts              per-student daily limit
lib/history.ts            save chats/messages
lib/rag/                  NCERT search (embeddings + pgvector)
supabase/schema.sql       database tables, security rules, search function
scripts/ingest_ncert.py   load NCERT chapters into the database
components/AuthPanel.tsx, HistoryPanel.tsx   login + saved chats UI
```
