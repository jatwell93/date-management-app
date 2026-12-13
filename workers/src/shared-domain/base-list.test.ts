import { describe, expect, it } from 'vitest';
import { baseListTierLevel, parseAdoptBaseListBody } from '../../../shared/domain/base-list';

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
