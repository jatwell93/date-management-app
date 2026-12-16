import { describe, expect, it } from 'vitest';
import {
  baseListTierLevel,
  parseAdoptBaseListBody,
  parseSyncBaseListBody,
} from '../../../shared/domain/base-list';

describe('parseSyncBaseListBody', () => {
  it('keeps the recorded margin when none is sent', () => {
    expect(parseSyncBaseListBody({})).toEqual({ ok: true, value: { marginPct: null } });
    expect(parseSyncBaseListBody({ marginPct: null })).toEqual({
      ok: true,
      value: { marginPct: null },
    });
  });

  it('accepts a whole margin from 0 to 90', () => {
    expect(parseSyncBaseListBody({ marginPct: 0 })).toEqual({ ok: true, value: { marginPct: 0 } });
    expect(parseSyncBaseListBody({ marginPct: 90 })).toEqual({
      ok: true,
      value: { marginPct: 90 },
    });
  });

  it.each([91, -1, 12.5, '30', NaN])('rejects margin %s', (marginPct) => {
    expect(parseSyncBaseListBody({ marginPct }).ok).toBe(false);
  });
});

describe('parseAdoptBaseListBody', () => {
  it('defaults the margin to 35', () => {
    expect(parseAdoptBaseListBody({ supplier: 'SIGMA' })).toEqual({
      ok: true,
      value: { supplier: 'SIGMA', marginPct: 35 },
    });
  });

  it('accepts a supplier in any case and the margin bounds', () => {
    expect(parseAdoptBaseListBody({ supplier: ' ch2 ', marginPct: 0 })).toMatchObject({
      ok: true,
      value: { supplier: 'CH2', marginPct: 0 },
    });
    expect(parseAdoptBaseListBody({ supplier: 'api', marginPct: 90 })).toMatchObject({
      ok: true,
      value: { supplier: 'API', marginPct: 90 },
    });
  });

  it.each([undefined, null, '', 'WOOLWORTHS', 5, ['SIGMA']])('refuses supplier %j', (supplier) => {
    expect(parseAdoptBaseListBody({ supplier })).toMatchObject({ ok: false });
  });

  it.each([-1, 91, 95, 35.5, '35', Number.NaN, Infinity])('refuses margin %j', (marginPct) => {
    expect(parseAdoptBaseListBody({ supplier: 'SIGMA', marginPct })).toMatchObject({ ok: false });
  });

  it('ignores a tier, limit or organization in the payload', () => {
    expect(
      parseAdoptBaseListBody({
        supplier: 'SIGMA',
        tierLevel: 3,
        room: 99999,
        organizationId: 'org-b',
      }),
    ).toEqual({ ok: true, value: { supplier: 'SIGMA', marginPct: 35 } });
  });
});

describe('baseListTierLevel', () => {
  it.each([
    ['free', 1],
    ['starter', 2],
    ['professional', 3],
    ['enterprise', 3],
    ['nonsense', 1],
  ])('maps %s to %i', (tier, level) => {
    expect(baseListTierLevel(tier)).toBe(level);
  });
});
