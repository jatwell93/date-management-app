import { describe, expect, it, vi } from 'vitest';
import { isTransientDbError, withTransientDbReadRetry } from './db-retry';

const noSleep = async (): Promise<void> => {};
const neon520 = (): Error => new Error('Server error (HTTP status 520): error code: 520');

describe('isTransientDbError', () => {
  it.each([502, 503, 504, 520, 524])('treats HTTP %i as transient', (status) => {
    expect(isTransientDbError(new Error(`Server error (HTTP status ${status}): x`))).toBe(true);
  });

  it('treats a fetch-level connection failure as transient', () => {
    expect(isTransientDbError(new Error('Error connecting to database: fetch failed'))).toBe(true);
  });

  it.each([
    'Server error (HTTP status 500): internal',
    'Server error (HTTP status 400): bad request',
    'relation "webhook_metrics" does not exist',
  ])('does not retry %s', (message) => {
    expect(isTransientDbError(new Error(message))).toBe(false);
  });
});

describe('withTransientDbReadRetry', () => {
  it('retries a transient 520 and returns the later result', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const fn = vi.fn().mockRejectedValueOnce(neon520()).mockResolvedValueOnce('ok');
    await expect(withTransientDbReadRetry(fn, { sleep: noSleep })).resolves.toBe('ok');
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it('rethrows a non-transient error immediately', async () => {
    const error = new Error('syntax error at or near "SELEC"');
    const fn = vi.fn().mockRejectedValue(error);
    await expect(withTransientDbReadRetry(fn, { sleep: noSleep })).rejects.toBe(error);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('gives up and rethrows after the attempt budget', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const sleep = vi.fn(async (_ms: number): Promise<void> => {});
    const fn = vi.fn().mockImplementation(() => Promise.reject(neon520()));
    await expect(
      withTransientDbReadRetry(fn, { attempts: 3, baseDelayMs: 100, sleep }),
    ).rejects.toThrow('HTTP status 520');
    expect(fn).toHaveBeenCalledTimes(3);
    expect(sleep.mock.calls.map(([ms]) => ms)).toEqual([100, 200]);
  });

  it('clamps caller-supplied attempts and delay', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const sleep = vi.fn(async (_ms: number): Promise<void> => {});
    const fn = vi.fn().mockImplementation(() => Promise.reject(neon520()));
    await expect(
      withTransientDbReadRetry(fn, { attempts: 50, baseDelayMs: 60_000, sleep }),
    ).rejects.toThrow('HTTP status 520');
    expect(fn).toHaveBeenCalledTimes(5);
    expect(sleep.mock.calls.map(([ms]) => ms)).toEqual([1000, 2000, 4000, 8000]);
  });
});
