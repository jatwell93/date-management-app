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

function httpStatusOf(error: Error): number | undefined {
  const typed = (error as { status?: unknown }).status;
  if (typeof typed === 'number') {
    return typed;
  }
  // NeonDbError (driver 1.x) carries no status field; the HTTP status only appears in the message.
  const match = /HTTP status (\d{3})/.exec(error.message);
  return match ? Number(match[1]) : undefined;
}

/**
 * Normalized reason a DB error is worth retrying (`http_520`, `connection`), or
 * null when it is not transient.
 */
export function transientDbErrorReason(error: unknown): string | null {
  if (!(error instanceof Error)) {
    return null;
  }
  const status = httpStatusOf(error);
  if (status !== undefined) {
    return TRANSIENT_HTTP_STATUSES.has(status) ? `http_${status}` : null;
  }
  // The driver sets `sourceError` only when the fetch itself failed (no HTTP response).
  const { sourceError } = error as { sourceError?: unknown };
  if (sourceError instanceof Error || error.message.startsWith('Error connecting to database')) {
    return 'connection';
  }
  return null;
}

export function isTransientDbError(error: unknown): boolean {
  return transientDbErrorReason(error) !== null;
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
      const reason = transientDbErrorReason(error);
      if (attempt >= attempts || reason === null) {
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
          reason,
        }),
      );
      await sleep(delayMs);
    }
  }
}
