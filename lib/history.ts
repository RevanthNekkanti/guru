// Saving chats to Supabase (server side, service role key). Reading is done in the
// browser with the student's own login; row-level security keeps chats private.

import { createServiceClient } from "./supabase/server";

// Returns the chat id to use: the existing one (if it belongs to this student) or a new one.
export async function getOrCreateChat(
  userId: string,
  chatId: string | undefined,
  firstMessage: string,
  board: string
): Promise<string | null> {
  const db = createServiceClient();
  if (chatId) {
    const { data } = await db.from("chats").select("id").eq("id", chatId).eq("user_id", userId).maybeSingle();
    if (data) return data.id;
  }
  const { data, error } = await db
    .from("chats")
    .insert({ user_id: userId, title: firstMessage.slice(0, 60), board })
    .select("id")
    .single();
  if (error) {
    console.error("[history] create chat failed:", error.message);
    return null;
  }
  return data.id;
}

export async function saveMessage(chatId: string, userId: string, role: "user" | "assistant", content: string) {
  const db = createServiceClient();
  const { error } = await db.from("messages").insert({ chat_id: chatId, user_id: userId, role, content });
  if (error) console.error("[history] save message failed:", error.message);
  await db.from("chats").update({ updated_at: new Date().toISOString() }).eq("id", chatId);
}
