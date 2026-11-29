// Simple in-memory per-IP rate limit (20 messages / hour) to protect free quotas.
// NOTE: memory is per server instance and resets on restart/redeploy, which is
// fine for Week 1. TODO (Week 2): move this to Supabase (per-user daily limits).

// Guests: 20 messages/hour by default. Set GUEST_HOURLY_LIMIT in .env.local to change it (handy while testing).
export const LIMIT = Number(process.env.GUEST_HOURLY_LIMIT) || 20;
const WINDOW_MS = 60 * 60 * 1000;
const hits = new Map<string, number[]>(); // ip -> timestamps of recent requests

// `key` is usually the IP; add a prefix (e.g. "voice:" + ip) to keep a separate counter.
export function checkRateLimit(ip: string, limit = LIMIT): { ok: boolean; retryAfterSec: number } {
  const now = Date.now();
  const recent = (hits.get(ip) ?? []).filter((t) => now - t < WINDOW_MS);
  if (recent.length >= limit) {
    hits.set(ip, recent);
    return { ok: false, retryAfterSec: Math.ceil((recent[0] + WINDOW_MS - now) / 1000) };
  }
  recent.push(now);
  hits.set(ip, recent);
  // Occasionally clean up old IPs so the Map doesn't grow forever.
  if (hits.size > 5000) {
    for (const [k, v] of hits) if (v.every((t) => now - t >= WINDOW_MS)) hits.delete(k);
  }
  return { ok: true, retryAfterSec: 0 };
}
