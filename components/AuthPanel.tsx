"use client";

// Login / logout panel. Uses an emailed magic link (no password) or Google sign-in.

import { useState } from "react";
import type { Session } from "@supabase/supabase-js";
import { getBrowserSupabase } from "@/lib/supabase/client";

export default function AuthPanel({ session, onClose }: { session: Session | null; onClose: () => void }) {
  const supabase = getBrowserSupabase();
  const [email, setEmail] = useState("");
  const [status, setStatus] = useState("");

  async function sendLink() {
    if (!supabase || !email.includes("@")) return setStatus("Enter a valid email.");
    setStatus("Sending…");
    const { error } = await supabase.auth.signInWithOtp({
      email,
      options: { emailRedirectTo: window.location.origin },
    });
    setStatus(error ? `Could not send: ${error.message}` : "Check your email and tap the login link ✅");
  }

  async function google() {
    await supabase?.auth.signInWithOAuth({ provider: "google", options: { redirectTo: window.location.origin } });
  }

  return (
    <div className="fixed inset-0 z-20 flex items-end justify-center bg-black/60 sm:items-center" onClick={onClose}>
      <div className="hud-panel w-full max-w-sm rounded-t-2xl p-5 sm:rounded-2xl" onClick={(e) => e.stopPropagation()}>
        {!supabase ? (
          <p className="text-sm text-[var(--hud-dim)]">Login isn&apos;t set up yet (Supabase keys missing in .env.local).</p>
        ) : session ? (
          <>
            <p className="hud-mono text-xs uppercase text-cyan-400">Logged in as</p>
            <p className="mb-4 break-all font-medium">{session.user.email}</p>
            <button
              className="hud-btn w-full rounded-xl py-2"
              onClick={async () => {
                await supabase.auth.signOut();
                onClose();
              }}
            >
              Log out
            </button>
          </>
        ) : (
          <>
            <h2 className="hud-mono mb-1 text-base font-bold uppercase text-cyan-300">Log in to save your chats</h2>
            <p className="mb-3 text-xs text-[var(--hud-dim)]">Logged-in students get saved history and a higher daily limit.</p>
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@example.com"
              className="hud-input mb-2 w-full rounded-xl px-3 py-2"
            />
            <button onClick={sendLink} className="hud-btn-solid mb-2 w-full rounded-xl py-2">
              Email me a login link
            </button>
            <button onClick={google} className="hud-btn w-full rounded-xl py-2">
              Continue with Google
            </button>
            {status && <p className="mt-3 text-sm text-[var(--hud-dim)]">{status}</p>}
          </>
        )}
      </div>
    </div>
  );
}
