/**
 * Bounded retry for idempotent (read-only) Neon HTTP queries that hit a
 * transient gateway failure — e.g. `Server error (HTTP status 520)` from the
 * Cloudflare edge in front of Neon's `/sql` endpoint.
 *
 * Never wrap writes: a 5xx can arrive after the server committed, so a retry
 * could apply the statement twice.
 */

const TRANSIENT_HTTP_STATUSES = new Set([502, 503, 504, 520, 521, 522, 523, 524]);

// Caps bound worst-case sleep so a scheduled handler stays inside Workers limits.
const MAX_ATTEMPTS = 5;
const MAX_BASE_DELAY_MS = 1000;

export interface TransientRetryOptions {
  attempts?: number;
  baseDelayMs?: number;
  label?: string;
  sleep?: (ms: number) => Promise<void>;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function isTransientDbError(error: unknown): boolean {
  const message = errorMessage(error);
  const status = /HTTP status (\d{3})/.exec(message);
  if (status) {
    return TRANSIENT_HTTP_STATUSES.has(Number(status[1]));
  }
  // Neon wraps fetch-level failures (connection reset, DNS) as "Error connecting to database".
  return /Error connecting to database|fetch failed|network connection lost/i.test(message);
}

const defaultSleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

export async function withTransientDbReadRetry<T>(
  fn: () => Promise<T>,
  options: TransientRetryOptions = {},
): Promise<T> {
  const attempts = Math.min(MAX_ATTEMPTS, Math.max(1, options.attempts ?? 3));
  const baseDelayMs = Math.min(MAX_BASE_DELAY_MS, Math.max(0, options.baseDelayMs ?? 200));
  const sleep = options.sleep ?? defaultSleep;

  for (let attempt = 1; ; attempt += 1) {
    try {
      return await fn();
    } catch (error) {
      if (attempt >= attempts || !isTransientDbError(error)) {
        throw error;
      }
      const delayMs = baseDelayMs * 2 ** (attempt - 1);
      console.warn(
        JSON.stringify({
          event: 'db_transient_retry',
          label: options.label,
          attempt,
          maxAttempts: attempts,
          delayMs,
          message: errorMessage(error),
        }),
      );
      await sleep(delayMs);
    }
  }
}
