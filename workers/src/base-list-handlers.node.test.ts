/**
 * Base list routes (openspec change add-base-sku-list, task 3.1): who may call
 * them, what the request may carry, and how refusals map to a status. The SQL
 * (tier cut-off, margin maths, exclusions, tenant scoping) is covered with real
 * SQL in `database.base-list.pglite.node.test.ts`.
 *
 * Runs under `vitest.node.config.mts` (`npm run test:db`).
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { resolveMinimalApiRoute, type MinimalApiRoute } from './minimal-api-routes';
import * as minimalEntrypoint from './index-minimal';
import { authenticateClerkRequest } from './clerk/bootstrap-handler';
import type { Database } from './database';
import type { Env } from './types/env';

vi.mock('./clerk/bootstrap-handler', () => ({
  authenticateClerkRequest: vi.fn(),
  getClerkAuthorizedParties: vi.fn(() => []),
  handleOrganizationBootstrap: vi.fn().mockResolvedValue(new Response('bootstrap')),
}));

const mockedAuthenticateClerkRequest = vi.mocked(authenticateClerkRequest);
const ENV = {} as Env;

function routes(): MinimalApiRoute[] {
  return (minimalEntrypoint as typeof minimalEntrypoint & { MINIMAL_API_ROUTES: MinimalApiRoute[] })
    .MINIMAL_API_ROUTES;
}

const emptyState = {
  supplier: null,
  marginPct: null,
  adoptedAt: null,
  productCount: 0,
  priceUpdatesAvailable: 0,
  availableBySupplier: { API: 0, SIGMA: 0, CH2: 0 },
};

/** User 7 of `org_123` with the given role and subscription tier. */
function database(
  methods: Partial<Record<keyof Database, unknown>> = {},
  options: { role?: string; tier?: string } = {},
): Database {
  const { role = 'admin', tier = 'free' } = options;
  return {
    getBaseListState: vi.fn().mockResolvedValue(emptyState),
    reconcileBaseListLocks: vi.fn().mockResolvedValue({ excess: 0, locked: 0 }),
    ...methods,
    sql: vi.fn((strings: TemplateStringsArray) => {
      const text = strings.join('');
      if (text.includes('FROM users')) {
        return Promise.resolve([{ id: 7, organizationId: 'org_123', role }]);
      }
      if (text.includes('FROM subscription_tiers')) {
        return Promise.resolve([{ tier_level: tier, status: 'active' }]);
      }
      return Promise.resolve([]);
    }),
  } as unknown as Database;
}

function send(method: string, pathname: string, db: Database, body?: unknown) {
  return resolveMinimalApiRoute(routes(), {
    request: new Request(`https://example.com${pathname}`, {
      method,
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
    pathname,
    method,
    db,
    env: ENV,
  });
}

const success = { kind: 'SUCCESS', imported: 3, skippedNoSupplierSku: 2, skippedLimit: 0 };

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  mockedAuthenticateClerkRequest.mockResolvedValue({
    clerkUserId: 'user_clerk_123',
    email: 'user@example.com',
    username: 'user',
    organizationId: 'org_123',
    organizationRole: 'org:admin',
  });
});

describe('POST /api/base-list/adopt', () => {
  it('adopts for the session organization with the tier from its subscription', async () => {
    const adoptBaseList = vi.fn().mockResolvedValue(success);
    const db = database({ adoptBaseList }, { tier: 'starter' });

    const response = await send('POST', '/api/base-list/adopt', db, {
      supplier: 'sigma',
      marginPct: 40,
    });

    expect(response?.status).toBe(200);
    expect(await response?.json()).toEqual({
      supplier: 'SIGMA',
      marginPct: 40,
      imported: 3,
      skippedNoSupplierSku: 2,
      skippedLimit: 0,
      limitReached: false,
    });
    expect(adoptBaseList).toHaveBeenCalledWith('org_123', {
      supplier: 'SIGMA',
      marginPct: 40,
      tierLevel: 2,
      room: 5000,
    });
  });

  it('defaults the margin to 35', async () => {
    const adoptBaseList = vi.fn().mockResolvedValue(success);

    await send('POST', '/api/base-list/adopt', database({ adoptBaseList }), { supplier: 'API' });

    expect(adoptBaseList).toHaveBeenCalledWith(
      'org_123',
      expect.objectContaining({ supplier: 'API', marginPct: 35, tierLevel: 1, room: 500 }),
    );
  });

  it('sizes the room from the products already held and reports the limit', async () => {
    const adoptBaseList = vi.fn().mockResolvedValue({ ...success, skippedLimit: 4 });
    const getBaseListState = vi.fn().mockResolvedValue({ ...emptyState, productCount: 480 });

    const response = await send(
      'POST',
      '/api/base-list/adopt',
      database({ adoptBaseList, getBaseListState }),
      { supplier: 'SIGMA' },
    );

    expect(adoptBaseList).toHaveBeenCalledWith('org_123', expect.objectContaining({ room: 20 }));
    expect(await response?.json()).toMatchObject({ skippedLimit: 4, limitReached: true });
  });

  it('ignores an organization, tier or limit in the payload', async () => {
    const adoptBaseList = vi.fn().mockResolvedValue(success);

    await send('POST', '/api/base-list/adopt', database({ adoptBaseList }), {
      supplier: 'SIGMA',
      organizationId: 'org_other',
      tierLevel: 3,
      tier: 'professional',
      room: 50000,
    });

    expect(adoptBaseList).toHaveBeenCalledWith('org_123', {
      supplier: 'SIGMA',
      marginPct: 35,
      tierLevel: 1,
      room: 500,
    });
  });

  it('lets a manager adopt', async () => {
    const adoptBaseList = vi.fn().mockResolvedValue(success);

    const response = await send(
      'POST',
      '/api/base-list/adopt',
      database({ adoptBaseList }, { role: 'manager' }),
      { supplier: 'SIGMA' },
    );

    expect(response?.status).toBe(200);
  });

  it.each([
    ['an unknown supplier', { supplier: 'WOOLWORTHS' }],
    ['a missing supplier', {}],
    ['a margin of 95', { supplier: 'SIGMA', marginPct: 95 }],
    ['a negative margin', { supplier: 'SIGMA', marginPct: -1 }],
    ['a fractional margin', { supplier: 'SIGMA', marginPct: 35.5 }],
  ])('refuses %s before any write', async (_name, body) => {
    const adoptBaseList = vi.fn();

    const response = await send('POST', '/api/base-list/adopt', database({ adoptBaseList }), body);

    expect(response?.status).toBe(400);
    expect(adoptBaseList).not.toHaveBeenCalled();
  });

  it('refuses a supplier that differs from the recorded one with 409', async () => {
    const adoptBaseList = vi.fn();
    const getBaseListState = vi.fn().mockResolvedValue({ ...emptyState, supplier: 'SIGMA' });

    const response = await send(
      'POST',
      '/api/base-list/adopt',
      database({ adoptBaseList, getBaseListState }),
      { supplier: 'CH2' },
    );

    expect(response?.status).toBe(409);
    expect(adoptBaseList).not.toHaveBeenCalled();
  });

  it('maps a conflict raised by the write to 409', async () => {
    const adoptBaseList = vi
      .fn()
      .mockResolvedValue({ kind: 'SUPPLIER_CONFLICT', recordedSupplier: 'API' });

    const response = await send('POST', '/api/base-list/adopt', database({ adoptBaseList }), {
      supplier: 'CH2',
    });

    expect(response?.status).toBe(409);
  });

  it('refuses with an over-plan message while the store holds more than its limit', async () => {
    const adoptBaseList = vi.fn();
    const getBaseListState = vi.fn().mockResolvedValue({ ...emptyState, productCount: 501 });

    const response = await send(
      'POST',
      '/api/base-list/adopt',
      database({ adoptBaseList, getBaseListState }),
      { supplier: 'SIGMA' },
    );

    expect(response?.status).toBe(402);
    expect(await response?.json()).toMatchObject({ code: 'OVER_PLAN', limit: 500 });
    expect(adoptBaseList).not.toHaveBeenCalled();
  });

  it('answers 500 when the write throws', async () => {
    const adoptBaseList = vi.fn().mockRejectedValue(new Error('boom'));

    const response = await send('POST', '/api/base-list/adopt', database({ adoptBaseList }), {
      supplier: 'SIGMA',
    });

    expect(response?.status).toBe(500);
  });
});

describe('POST /api/base-list/top-up', () => {
  const recorded = { ...emptyState, supplier: 'CH2', marginPct: 50, productCount: 10 };

  it('uses the recorded supplier and margin and ignores the body', async () => {
    const adoptBaseList = vi.fn().mockResolvedValue(success);
    const getBaseListState = vi.fn().mockResolvedValue(recorded);

    const response = await send(
      'POST',
      '/api/base-list/top-up',
      database({ adoptBaseList, getBaseListState }, { tier: 'starter' }),
      { supplier: 'API', marginPct: 10 },
    );

    expect(response?.status).toBe(200);
    expect(adoptBaseList).toHaveBeenCalledWith('org_123', {
      supplier: 'CH2',
      marginPct: 50,
      tierLevel: 2,
      room: 4990,
    });
  });

  it('takes the supplier and margin from the body when none is recorded', async () => {
    const adoptBaseList = vi.fn().mockResolvedValue(success);

    await send('POST', '/api/base-list/top-up', database({ adoptBaseList }), {
      supplier: 'sigma',
      marginPct: 40,
    });

    expect(adoptBaseList).toHaveBeenCalledWith(
      'org_123',
      expect.objectContaining({ supplier: 'SIGMA', marginPct: 40 }),
    );
  });

  it('asks for a supplier when none is recorded or sent', async () => {
    const adoptBaseList = vi.fn();

    const response = await send('POST', '/api/base-list/top-up', database({ adoptBaseList }), {});

    expect(response?.status).toBe(400);
    expect(adoptBaseList).not.toHaveBeenCalled();
  });

  it('refuses while the store holds more than its plan allows', async () => {
    const adoptBaseList = vi.fn();
    const getBaseListState = vi.fn().mockResolvedValue({ ...recorded, productCount: 501 });

    const response = await send(
      'POST',
      '/api/base-list/top-up',
      database({ adoptBaseList, getBaseListState }),
      {},
    );

    expect(response?.status).toBe(402);
    expect(adoptBaseList).not.toHaveBeenCalled();
  });

  it('refuses a team member without touching data', async () => {
    const adoptBaseList = vi.fn();
    const getBaseListState = vi.fn();

    const response = await send(
      'POST',
      '/api/base-list/top-up',
      database({ adoptBaseList, getBaseListState }, { role: 'team_member' }),
      {},
    );

    expect(response?.status).toBe(403);
    expect(adoptBaseList).not.toHaveBeenCalled();
    expect(getBaseListState).not.toHaveBeenCalled();
  });
});

describe('POST /api/base-list/sync', () => {
  const synced = { marginPct: 35, updated: 2, skippedEdited: 1, retired: 0 };

  it('syncs the session organization with the recorded margin when the body is empty', async () => {
    const syncBaseList = vi.fn().mockResolvedValue(synced);

    const response = await send('POST', '/api/base-list/sync', database({ syncBaseList }));

    expect(response?.status).toBe(200);
    expect(await response?.json()).toEqual(synced);
    expect(syncBaseList).toHaveBeenCalledWith('org_123', null);
  });

  it('passes a new margin through and ignores an organization in the payload', async () => {
    const syncBaseList = vi.fn().mockResolvedValue({ ...synced, marginPct: 30 });

    await send('POST', '/api/base-list/sync', database({ syncBaseList }), {
      marginPct: 30,
      organizationId: 'org_evil',
    });

    expect(syncBaseList).toHaveBeenCalledWith('org_123', 30);
  });

  it.each([[91], [-1], [12.5], ['30']])('rejects margin %s', async (marginPct) => {
    const syncBaseList = vi.fn();

    const response = await send('POST', '/api/base-list/sync', database({ syncBaseList }), {
      marginPct,
    });

    expect(response?.status).toBe(400);
    expect(syncBaseList).not.toHaveBeenCalled();
  });

  it('refuses with 402 while the store is over plan', async () => {
    const syncBaseList = vi.fn();
    const getBaseListState = vi.fn().mockResolvedValue({ ...emptyState, productCount: 501 });

    const response = await send(
      'POST',
      '/api/base-list/sync',
      database({ syncBaseList, getBaseListState }),
      {},
    );

    expect(response?.status).toBe(402);
    expect(syncBaseList).not.toHaveBeenCalled();
  });

  it('refuses a team member without touching data', async () => {
    const syncBaseList = vi.fn();

    const response = await send(
      'POST',
      '/api/base-list/sync',
      database({ syncBaseList }, { role: 'team_member' }),
      {},
    );

    expect(response?.status).toBe(403);
    expect(syncBaseList).not.toHaveBeenCalled();
  });

  it('returns 500 when the sync fails', async () => {
    const syncBaseList = vi.fn().mockRejectedValue(new Error('boom'));

    const response = await send('POST', '/api/base-list/sync', database({ syncBaseList }), {});

    expect(response?.status).toBe(500);
  });
});

describe('lock reconcile calls', () => {
  it('reconciles with the tier limit after adopt, top-up and sync', async () => {
    const reconcileBaseListLocks = vi.fn().mockResolvedValue({ excess: 0, locked: 0 });
    const adoptBaseList = vi.fn().mockResolvedValue(success);
    const syncBaseList = vi.fn().mockResolvedValue({
      marginPct: 35,
      updated: 0,
      skippedEdited: 0,
      retired: 0,
    });
    const db = database({ reconcileBaseListLocks, adoptBaseList, syncBaseList });

    await send('POST', '/api/base-list/adopt', db, { supplier: 'API' });
    await send('POST', '/api/base-list/top-up', db, { supplier: 'API' });
    await send('POST', '/api/base-list/sync', db, {});

    expect(reconcileBaseListLocks).toHaveBeenCalledTimes(3);
    expect(reconcileBaseListLocks).toHaveBeenCalledWith('org_123', 500);
  });

  it('reconciles before reading the status, so a missed webhook is repaired', async () => {
    const order: string[] = [];
    const reconcileBaseListLocks = vi.fn(async () => {
      order.push('reconcile');
      return { excess: 0, locked: 0 };
    });
    const getBaseListState = vi.fn(async () => {
      order.push('state');
      return emptyState;
    });

    await send(
      'GET',
      '/api/base-list/status',
      database({ reconcileBaseListLocks, getBaseListState }, { tier: 'starter' }),
    );

    expect(order).toEqual(['reconcile', 'state']);
    expect(reconcileBaseListLocks).toHaveBeenCalledWith('org_123', 5000);
  });

  it('still serves the status when the safety-net reconcile fails', async () => {
    const reconcileBaseListLocks = vi.fn().mockRejectedValue(new Error('db down'));
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    const response = await send(
      'GET',
      '/api/base-list/status',
      database({ reconcileBaseListLocks }),
    );

    expect(response?.status).toBe(200);
    expect(errorSpy).toHaveBeenCalled();
    errorSpy.mockRestore();
  });
});

describe('GET /api/base-list/status', () => {
  it('reports the store, its tier and whether it is over plan', async () => {
    const getBaseListState = vi.fn().mockResolvedValue({
      ...emptyState,
      supplier: 'SIGMA',
      marginPct: 35,
      productCount: 501,
    });

    const response = await send('GET', '/api/base-list/status', database({ getBaseListState }));

    expect(getBaseListState).toHaveBeenCalledWith('org_123', 1);
    expect(await response?.json()).toMatchObject({
      supplier: 'SIGMA',
      marginPct: 35,
      tier: 'free',
      tierLevel: 1,
      skuLimit: 500,
      overPlan: true,
    });
  });

  it('is not over plan at exactly the limit', async () => {
    const getBaseListState = vi.fn().mockResolvedValue({ ...emptyState, productCount: 500 });

    const response = await send('GET', '/api/base-list/status', database({ getBaseListState }));

    expect(await response?.json()).toMatchObject({ overPlan: false });
  });

  it.each([
    ['GET', '/api/base-list/status', 'getBaseListState', undefined],
    ['POST', '/api/base-list/adopt', 'adoptBaseList', { supplier: 'SIGMA' }],
  ] as const)(
    'refuses a team member on %s %s without touching data',
    async (method, path, fn, body) => {
      const spy = vi.fn();

      const response = await send(
        method,
        path,
        database({ [fn]: spy }, { role: 'team_member' }),
        body,
      );

      expect(response?.status).toBe(403);
      expect(spy).not.toHaveBeenCalled();
    },
  );
});
