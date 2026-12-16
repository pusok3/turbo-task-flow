export const SYNC_RETRY_BASE_MS = 5_000;
export const SYNC_RETRY_MAX_MS = 5 * 60_000;

/** Exponential backoff after a failed automatic push. Attempt 1 waits 5 s. */
export function syncRetryDelayMs(attempt: number): number {
  if (!Number.isFinite(attempt) || attempt < 1) return SYNC_RETRY_BASE_MS;
  const exponent = Math.min(Math.floor(attempt) - 1, 6);
  return Math.min(SYNC_RETRY_MAX_MS, SYNC_RETRY_BASE_MS * 2 ** exponent);
}
