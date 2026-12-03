/**
 * Sign-in attempt limit for the one-person sign-in page. Pure functions so they can be tested without Cloudflare.
 * After MAX_FAILS wrong passphrases inside WINDOW_MS, sign-in is paused until WINDOW_MS after the last wrong try.
 * Tries made while paused are not counted, so the pause does not keep extending itself.
 */
export const MAX_FAILS = 5;
export const WINDOW_MS = 15 * 60 * 1000;

/** @param {number[]} fails timestamps of wrong tries  @returns {{locked:boolean, retryInMs:number}} */
export function evaluate(fails, now) {
  const recent = (fails || []).filter((t) => now - t < WINDOW_MS);
  if (recent.length >= MAX_FAILS) return { locked: true, retryInMs: Math.max(0, WINDOW_MS - (now - Math.max(...recent))) };
  return { locked: false, retryInMs: 0 };
}

/** The list to store after one more wrong try (old ones dropped). */
export function record(fails, now) {
  return [...(fails || []).filter((t) => now - t < WINDOW_MS), now].slice(-20);
}
