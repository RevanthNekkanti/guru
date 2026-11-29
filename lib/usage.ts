// Per-student daily message limit, stored in Supabase (table usage_daily).
// Replaces the Week 1 IP limit for logged-in students; guests still use lib/rateLimit.ts.

import { createServiceClient } from "./supabase/server";

export const DAILY_LIMIT = Number(process.env.DAILY_LIMIT) || 30;

// Counts this message and says whether the student is still within today's limit.
export async function consumeDaily(userId: string): Promise<{ ok: boolean; used: number }> {
  const { data, error } = await createServiceClient().rpc("increment_usage", { p_user: userId });
  if (error) {
    console.error("[usage] increment failed:", error.message);
    return { ok: true, used: 0 }; // don't block students because of our own database problem
  }
  const used = Number(data);
  return { ok: used <= DAILY_LIMIT, used };
}
