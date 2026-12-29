import { describe, expect, it, vi } from 'vitest';
import { isTransientDbError, transientDbErrorReason, withTransientDbReadRetry } from './db-retry';

const noSleep = async (): Promise<void> => {};
const neon520 = (): Error => new Error('Server error (HTTP status 520): error code: 520');

describe('isTransientDbError', () => {
  it.each([502, 503, 504, 520, 524])('treats HTTP %i as transient', (status) => {
    expect(isTransientDbError(new Error(`Server error (HTTP status ${status}): x`))).toBe(true);
  });

  it('prefers a typed status over the message', () => {
    const error = Object.assign(new Error('Server error (HTTP status 520): x'), { status: 400 });
    expect(isTransientDbError(error)).toBe(false);
  });

  it('treats a driver error wrapping a failed fetch as a connection failure', () => {
    const error = Object.assign(new Error('Error connecting to database: TypeError'), {
      sourceError: new TypeError('fetch failed'),
    });
    expect(transientDbErrorReason(error)).toBe('connection');
  });

  it.each([
    'Server error (HTTP status 500): internal',
    'Server error (HTTP status 400): bad request',
    'relation "webhook_metrics" does not exist',
    'fetch failed',
  ])('does not retry %s', (message) => {
    expect(isTransientDbError(new Error(message))).toBe(false);
  });
});

describe('withTransientDbReadRetry', () => {
  it('retries a transient 520 and logs a normalized reason, not the raw message', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const fn = vi.fn().mockRejectedValueOnce(neon520()).mockResolvedValueOnce('ok');
    await expect(withTransientDbReadRetry(fn, { sleep: noSleep })).resolves.toBe('ok');
    expect(fn).toHaveBeenCalledTimes(2);
    const logged = JSON.parse(String(warn.mock.calls[0][0])) as Record<string, unknown>;
    expect(logged).toMatchObject({ event: 'db_transient_retry', reason: 'http_520' });
    expect(logged).not.toHaveProperty('message');
  });

  it('rethrows a non-transient error immediately', async () => {
    const error = new Error('syntax error at or near "SELEC"');
    const fn = vi.fn().mockRejectedValue(error);
    await expect(withTransientDbReadRetry(fn, { sleep: noSleep })).rejects.toBe(error);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it.each([
    { attempts: 3, baseDelayMs: 100, calls: 3, delays: [100, 200] },
    // Caller options above the caps are clamped to 5 attempts / 1000ms base delay.
    { attempts: 50, baseDelayMs: 60_000, calls: 5, delays: [1000, 2000, 4000, 8000] },
  ])(
    'gives up after the attempt budget (attempts=$attempts, baseDelayMs=$baseDelayMs)',
    async ({ attempts, baseDelayMs, calls, delays }) => {
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      const sleep = vi.fn(async (_ms: number): Promise<void> => {});
      const fn = vi.fn().mockImplementation(() => Promise.reject(neon520()));
      await expect(withTransientDbReadRetry(fn, { attempts, baseDelayMs, sleep })).rejects.toThrow(
        'HTTP status 520',
      );
      expect(fn).toHaveBeenCalledTimes(calls);
      expect(sleep.mock.calls.map(([ms]) => ms)).toEqual(delays);
    },
  );
});
