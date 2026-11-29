"use client";

// Lists the logged-in student's past chats. Reads straight from Supabase using the
// student's own login; row-level security makes sure they only ever see their own.

import { useEffect, useState } from "react";
import { getBrowserSupabase } from "@/lib/supabase/client";

type ChatRow = { id: string; title: string; updated_at: string };

export default function HistoryPanel({
  onSelect,
  onNew,
  onClose,
}: {
  onSelect: (chatId: string) => void;
  onNew: () => void;
  onClose: () => void;
}) {
  const [chats, setChats] = useState<ChatRow[] | null>(null);

  useEffect(() => {
    getBrowserSupabase()
      ?.from("chats")
      .select("id, title, updated_at")
      .order("updated_at", { ascending: false })
      .limit(40)
      .then(({ data }) => setChats((data as ChatRow[]) ?? []));
  }, []);

  async function remove(id: string) {
    await getBrowserSupabase()?.from("chats").delete().eq("id", id);
    setChats((c) => c?.filter((x) => x.id !== id) ?? null);
  }

  return (
    <div className="fixed inset-0 z-20 bg-black/60" onClick={onClose}>
      <aside className="hud-panel h-full w-72 max-w-[85%] overflow-y-auto rounded-none border-y-0 border-l-0 p-4" onClick={(e) => e.stopPropagation()}>
        <button onClick={onNew} className="hud-btn-solid mb-3 w-full rounded-xl py-2">
          + New chat
        </button>
        {chats === null && <p className="text-sm text-[var(--hud-dim)]">Loading…</p>}
        {chats?.length === 0 && <p className="text-sm text-[var(--hud-dim)]">No saved chats yet.</p>}
        <ul className="space-y-1">
          {chats?.map((c) => (
            <li key={c.id} className="flex items-center gap-1">
              <button onClick={() => onSelect(c.id)} className="flex-1 truncate rounded-lg px-2 py-2 text-left text-sm hover:bg-cyan-400/10">
                {c.title}
              </button>
              <button onClick={() => remove(c.id)} aria-label="Delete chat" className="px-2 text-[var(--hud-dim)]">
                ✕
              </button>
            </li>
          ))}
        </ul>
      </aside>
    </div>
  );
}
