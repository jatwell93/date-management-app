import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  resolveBootstrapApiRoute,
  resolveMinimalApiRoute,
  type MinimalApiRoute,
} from './minimal-api-routes';
import * as minimalEntrypoint from './index-minimal';
import { authenticateClerkRequest } from './clerk/bootstrap-handler';
import type { Database } from './database';
import type { Env } from './types/env';
import { UNLIMITED_CAP } from './utils/usage-limits';
import { DuplicateInventoryItemError } from './db-errors';

vi.mock('./clerk/bootstrap-handler', () => ({
  authenticateClerkRequest: vi.fn(),
  getClerkAuthorizedParties: vi.fn(() => []),
  handleOrganizationBootstrap: vi.fn().mockResolvedValue(new Response('bootstrap')),
}));

// The bare env is the deployed default: USAGE_LIMITS_ENFORCE unset, so limits
// are measured and logged but not enforced (workers/src/utils/usage-limits.ts).
const env = {} as Env;
const enforcingEnv = { USAGE_LIMITS_ENFORCE: 'true' } as Env;
const db = {} as Database;
const mockedAuthenticateClerkRequest = vi.mocked(authenticateClerkRequest);
const authenticatedClerkOrgContext = {
  clerkUserId: 'user_clerk_123',
  email: 'user@example.com',
  username: 'user',
  organizationId: 'org_123',
  organizationRole: 'org:admin',
};

function getMinimalRoutes(): MinimalApiRoute[] {
  return (
    minimalEntrypoint as typeof minimalEntrypoint & {
      MINIMAL_API_ROUTES?: MinimalApiRoute[];
    }
  ).MINIMAL_API_ROUTES!;
}

function createAuthenticatedOrgDatabase(
  tableRowsByQueryText: Record<string, unknown[]>,
  methodOverrides: Partial<Record<keyof Database, unknown>> = {},
): Database {
  return {
    ...methodOverrides,
    sql: vi.fn((strings: TemplateStringsArray) => {
      const query = strings.join(' ');

      if (query.includes('FROM users')) {
        return Promise.resolve([{ id: 7, organizationId: 'org_123', role: 'admin' }]);
      }

      const matchingRows = Object.entries(tableRowsByQueryText).find(([queryText]) =>
        query.includes(queryText),
      )?.[1];

      return Promise.resolve(matchingRows ?? []);
    }),
  } as unknown as Database;
}

function resolveMinimalGet(pathname: string, database: Database = db, requestPath = pathname) {
  return resolveMinimalApiRoute(getMinimalRoutes(), {
    request: new Request(`https://example.com${requestPath}`),
    pathname,
    method: 'GET',
    db: database,
    env,
  });
}

/**
 * The structured record for `event`, chosen by name rather than by position.
 * The entitlement gate (#489) also writes a JSON warning on the create paths,
 * so an index-based assertion here would be pinning call ordering rather than
 * the usage-limit record it means to check.
 */
function findWarnEvent(
  warn: { mock: { calls: unknown[][] } },
  event: string,
): Record<string, unknown> | undefined {
  return warn.mock.calls
    .map((call) => {
      try {
        return JSON.parse(String(call[0])) as Record<string, unknown>;
      } catch {
        return undefined;
      }
    })
    .find((record) => record?.event === event);
}

describe('minimal API route table', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('dispatches static API routes by method and pathname', async () => {
    const handleGetProducts = vi.fn().mockResolvedValue(new Response('products'));
    const routes: MinimalApiRoute[] = [['GET', '/api/products', handleGetProducts]];

    const response = await resolveMinimalApiRoute(routes, {
      request: new Request('https://example.com/api/products'),
      pathname: '/api/products',
      method: 'GET',
      db,
      env,
    });

    expect(response?.status).toBe(200);
    expect(handleGetProducts).toHaveBeenCalledWith(expect.any(Request), db, env);
  });

  it('passes dynamic pathnames to matching handlers', async () => {
    const handleUpdateInventoryItem = vi.fn().mockResolvedValue(new Response('inventory'));
    const routes: MinimalApiRoute[] = [
      ['PUT', /^\/api\/inventory-items\/\d+$/, handleUpdateInventoryItem, 'path'],
    ];

    const response = await resolveMinimalApiRoute(routes, {
      request: new Request('https://example.com/api/inventory-items/42', { method: 'PUT' }),
      pathname: '/api/inventory-items/42',
      method: 'PUT',
      db,
      env,
    });

    expect(response?.status).toBe(200);
    expect(handleUpdateInventoryItem).toHaveBeenCalledWith(
      expect.any(Request),
      db,
      env,
      '/api/inventory-items/42',
    );
  });

  it('returns null for unknown routes', async () => {
    const routes: MinimalApiRoute[] = [['GET', '/api/products', vi.fn()]];

    const response = await resolveMinimalApiRoute(routes, {
      request: new Request('https://example.com/api/nope'),
      pathname: '/api/nope',
      method: 'GET',
      db,
      env,
    });

    expect(response).toBeNull();
  });

  it('dispatches bootstrap routes without requiring a database instance', async () => {
    const handleBootstrap = vi.fn().mockResolvedValue(new Response('bootstrap'));
    const routes: MinimalApiRoute[] = [
      ['POST', '/api/organization/bootstrap', handleBootstrap, 'bootstrap'],
      ['GET', '/api/products', vi.fn()],
    ];

    const response = await resolveBootstrapApiRoute(routes, {
      request: new Request('https://example.com/api/organization/bootstrap', { method: 'POST' }),
      pathname: '/api/organization/bootstrap',
      method: 'POST',
      env,
    });

    expect(response?.status).toBe(200);
    expect(handleBootstrap).toHaveBeenCalledWith(expect.any(Request), env);
  });

  it('registers the expired-loss report route used by the frontend', () => {
    const routes = getMinimalRoutes();

    expect(routes).toEqual(
      expect.arrayContaining([
        expect.arrayContaining(['GET', '/api/expired-items/reports/expired-losses']),
        expect.arrayContaining(['GET', '/api/reports/store-walk-audit']),
      ]),
    );
  });

  it('registers subscription settings routes used by the frontend', () => {
    expect(getMinimalRoutes()).toEqual(
      expect.arrayContaining([
        expect.arrayContaining(['GET', '/api/subscription/current']),
        expect.arrayContaining(['GET', '/api/organization/usage']),
      ]),
    );
  });

  it('registers supplier credit brand review, correction, and disposal routes', () => {
    expect(getMinimalRoutes()).toEqual(
      expect.arrayContaining([
        expect.arrayContaining(['GET', '/api/supplier-credits/suppliers']),
        expect.arrayContaining(['POST', '/api/supplier-credits/suppliers']),
        expect.arrayContaining(['PUT', /^\/api\/supplier-credits\/suppliers\/\d+$/]),
        expect.arrayContaining(['PATCH', /^\/api\/supplier-credits\/suppliers\/\d+$/]),
        expect.arrayContaining(['DELETE', /^\/api\/supplier-credits\/suppliers\/\d+\/policy$/]),
        expect.arrayContaining(['GET', '/api/supplier-credits/policy-review']),
        expect.arrayContaining(['POST', '/api/supplier-credits/policy-review/bulk-attach']),
        expect.arrayContaining(['POST', '/api/supplier-credits/brands/bulk-link']),
        expect.arrayContaining(['GET', '/api/supplier-credits/brands']),
        expect.arrayContaining(['GET', '/api/supplier-credits/brand-review']),
        expect.arrayContaining(['POST', '/api/supplier-credits/brands']),
        expect.arrayContaining(['PUT', /^\/api\/supplier-credits\/brands\/\d+\/supplier$/]),
        expect.arrayContaining(['PUT', /^\/api\/supplier-credits\/products\/\d+\/supplier$/]),
        expect.arrayContaining(['POST', /^\/api\/supplier-credits\/claimable-pool\/\d+\/dispose$/]),
        expect.arrayContaining(['GET', '/api/supplier-credits/claimable-pool']),
        expect.arrayContaining(['GET', '/api/supplier-credits/recovery-report']),
        expect.arrayContaining(['GET', '/api/supplier-credits/claims']),
        expect.arrayContaining(['GET', '/api/platform/catalogue-corrections']),
        expect.arrayContaining(['PATCH', /^\/api\/platform\/catalogue-corrections\/\d+$/]),
      ]),
    );
  });

  it('registers store walk tracking routes under store areas', () => {
    expect(getMinimalRoutes()).toEqual(
      expect.arrayContaining([
        expect.arrayContaining(['GET', '/api/store-areas/check-cycles']),
        expect.arrayContaining(['POST', '/api/store-areas/check-cycles']),
        expect.arrayContaining(['POST', /^\/api\/store-areas\/check-cycles\/\d+\/complete$/]),
        expect.arrayContaining(['POST', '/api/store-areas/bay-checks']),
        expect.arrayContaining(['GET', '/api/store-areas/floor-progress']),
      ]),
    );
  });

  it('creates, completes, records, and reads store walk tracking from authenticated org context', async () => {
    mockedAuthenticateClerkRequest.mockResolvedValue(authenticatedClerkOrgContext);
    const dbWithStoreWalk = {
      sql: vi.fn((strings: TemplateStringsArray) => {
        const query = strings.join(' ');
        if (query.includes('FROM users')) {
          return Promise.resolve([{ id: 7, organizationId: 'org_123', role: 'admin' }]);
        }
        return Promise.resolve([]);
      }),
      createCheckCycle: vi.fn().mockResolvedValue({ id: 11, name: 'Morning walk' }),
      completeCheckCycle: vi.fn().mockResolvedValue({ id: 11, status: 'completed' }),
      recordBayCheck: vi.fn().mockResolvedValue({ id: 22, storeAreaId: 5 }),
      getFloorProgress: vi.fn().mockResolvedValue({ activeCycle: { id: 11 }, departments: [] }),
    } as unknown as Database;

    const createCycle = await resolveMinimalApiRoute(getMinimalRoutes(), {
      request: new Request('https://example.com/api/store-areas/check-cycles', {
        method: 'POST',
        body: JSON.stringify({ name: 'Morning walk' }),
      }),
      pathname: '/api/store-areas/check-cycles',
      method: 'POST',
      db: dbWithStoreWalk,
      env,
    });
    const completeCycle = await resolveMinimalApiRoute(getMinimalRoutes(), {
      request: new Request('https://example.com/api/store-areas/check-cycles/11/complete', {
        method: 'POST',
      }),
      pathname: '/api/store-areas/check-cycles/11/complete',
      method: 'POST',
      db: dbWithStoreWalk,
      env,
    });
    const recordCheck = await resolveMinimalApiRoute(getMinimalRoutes(), {
      request: new Request('https://example.com/api/store-areas/bay-checks', {
        method: 'POST',
        body: JSON.stringify({ storeAreaId: 5, itemsAddedCount: 2 }),
      }),
      pathname: '/api/store-areas/bay-checks',
      method: 'POST',
      db: dbWithStoreWalk,
      env,
    });
    const progress = await resolveMinimalGet('/api/store-areas/floor-progress', dbWithStoreWalk);

    expect(createCycle?.status).toBe(201);
    expect(completeCycle?.status).toBe(200);
    expect(recordCheck?.status).toBe(201);
    expect(progress?.status).toBe(200);
    expect(dbWithStoreWalk.createCheckCycle).toHaveBeenCalledWith('org_123', {
      name: 'Morning walk',
      startedAt: undefined,
    });
    expect(dbWithStoreWalk.completeCheckCycle).toHaveBeenCalledWith('org_123', 11);
    expect(dbWithStoreWalk.recordBayCheck).toHaveBeenCalledWith('org_123', 7, {
      storeAreaId: 5,
      checkedAt: undefined,
      itemsAddedCount: 2,
      notes: undefined,
    });
    expect(dbWithStoreWalk.getFloorProgress).toHaveBeenCalledWith('org_123');
  });

  it('returns the default markdown matrix for an authenticated organization', async () => {
    mockedAuthenticateClerkRequest.mockResolvedValue(authenticatedClerkOrgContext);
    const dbWithRows = createAuthenticatedOrgDatabase({
      'FROM organization_markdown_config': [],
      'FROM products': [],
    });

    const response = await resolveMinimalGet('/api/markdown-config', dbWithRows);

    expect(response?.status).toBe(200);
    await expect(response?.json()).resolves.toEqual({
      matrices: {
        NO_CREDIT: {
          band1: { percentage: 50, basis: 'cost' },
          band2: { percentage: 60, basis: 'cost' },
          band3: { percentage: 75, basis: 'cost' },
        },
        FULL_CREDIT: {
          band1: { percentage: 20, basis: 'cost' },
          band2: { percentage: 20, basis: 'cost' },
          band3: { percentage: 20, basis: 'cost' },
        },
      },
      matrix: {
        band1: { percentage: 50, basis: 'cost' },
        band2: { percentage: 60, basis: 'cost' },
        band3: { percentage: 75, basis: 'cost' },
      },
      hasRetailData: false,
    });
  });

  it('persists a valid markdown matrix for organization admins', async () => {
    mockedAuthenticateClerkRequest.mockResolvedValue(authenticatedClerkOrgContext);
    const dbWithRows = createAuthenticatedOrgDatabase({
      'FROM products': [{ id: 1 }],
      'INSERT INTO organization_markdown_config': [
        {
          band1_percentage: 40,
          band2_percentage: 55,
          band3_percentage: 80,
          band1_basis: 'retail',
          band2_basis: 'cost',
          band3_basis: 'retail',
        },
      ],
    });

    const response = await resolveMinimalApiRoute(getMinimalRoutes(), {
      request: new Request('https://example.com/api/markdown-config', {
        method: 'PUT',
        body: JSON.stringify({
          band1: { percentage: 40, basis: 'retail' },
          band2: { percentage: 55, basis: 'cost' },
          band3: { percentage: 80, basis: 'retail' },
        }),
      }),
      pathname: '/api/markdown-config',
      method: 'PUT',
      db: dbWithRows,
      env,
    });

    expect(response?.status).toBe(200);
    await expect(response?.json()).resolves.toEqual({
      matrices: {
        NO_CREDIT: {
          band1: { percentage: 40, basis: 'retail' },
          band2: { percentage: 55, basis: 'cost' },
          band3: { percentage: 80, basis: 'retail' },
        },
        FULL_CREDIT: {
          band1: { percentage: 20, basis: 'cost' },
          band2: { percentage: 20, basis: 'cost' },
          band3: { percentage: 20, basis: 'cost' },
        },
      },
      matrix: {
        band1: { percentage: 40, basis: 'retail' },
        band2: { percentage: 55, basis: 'cost' },
        band3: { percentage: 80, basis: 'retail' },
      },
      hasRetailData: true,
    });
  });

  it('persists both scoped matrices with one atomic upsert statement', async () => {
    mockedAuthenticateClerkRequest.mockResolvedValue(authenticatedClerkOrgContext);
    const queries: string[] = [];
    const database = {
      sql: vi.fn((strings: TemplateStringsArray) => {
        const query = strings.join(' ');
        queries.push(query);
        if (query.includes('FROM users')) {
          return Promise.resolve([{ id: 7, organizationId: 'org_123', role: 'admin' }]);
        }
        if (query.includes('FROM products')) return Promise.resolve([]);
        return Promise.resolve([]);
      }),
    } as unknown as Database;
    const NO_CREDIT = {
      band1: { percentage: 50, basis: 'cost' },
      band2: { percentage: 60, basis: 'cost' },
      band3: { percentage: 75, basis: 'cost' },
    };
    const FULL_CREDIT = {
      band1: { percentage: 10, basis: 'cost' },
      band2: { percentage: 20, basis: 'cost' },
      band3: { percentage: 30, basis: 'cost' },
    };

    const response = await resolveMinimalApiRoute(getMinimalRoutes(), {
      request: new Request('https://example.com/api/markdown-config', {
        method: 'PUT',
        body: JSON.stringify({ matrices: { NO_CREDIT, FULL_CREDIT } }),
      }),
      pathname: '/api/markdown-config',
      method: 'PUT',
      db: database,
      env,
    });

    expect(response?.status).toBe(200);
    expect(
      queries.filter((query) => query.includes('INSERT INTO organization_markdown_config')),
    ).toHaveLength(1);
    expect(
      queries.find((query) => query.includes('INSERT INTO organization_markdown_config')),
    ).toContain('ON CONFLICT (organization_id, credit_scope)');
    await expect(response?.json()).resolves.toMatchObject({
      matrices: { NO_CREDIT, FULL_CREDIT },
      matrix: NO_CREDIT,
    });
  });

  it.each([null, '', '50'])('rejects non-numeric markdown percentages (%j)', async (percentage) => {
    mockedAuthenticateClerkRequest.mockResolvedValue(authenticatedClerkOrgContext);
    const database = createAuthenticatedOrgDatabase({});

    const response = await resolveMinimalApiRoute(getMinimalRoutes(), {
      request: new Request('https://example.com/api/markdown-config', {
        method: 'PUT',
        body: JSON.stringify({
          band1: { percentage, basis: 'cost' },
          band2: { percentage: 60, basis: 'cost' },
          band3: { percentage: 75, basis: 'cost' },
        }),
      }),
      pathname: '/api/markdown-config',
      method: 'PUT',
      db: database,
      env,
    });

    expect(response?.status).toBe(400);
    expect(database.sql).not.toHaveBeenCalledWith(
      expect.arrayContaining([expect.stringContaining('INSERT INTO organization_markdown_config')]),
    );
  });

  it('degrades to the default matrix when the markdown schema is not yet migrated', async () => {
    mockedAuthenticateClerkRequest.mockResolvedValue(authenticatedClerkOrgContext);
    // Simulate Neon migration 0003 not applied: the config table and
    // products.retail_price column are missing (undefined_table / undefined_column).
    const dbMissingSchema = {
      sql: vi.fn((strings: TemplateStringsArray) => {
        const query = strings.join(' ');
        if (query.includes('FROM users')) {
          return Promise.resolve([{ id: 7, organizationId: 'org_123', role: 'admin' }]);
        }
        if (query.includes('organization_markdown_config')) {
          return Promise.reject(
            Object.assign(new Error('relation "organization_markdown_config" does not exist'), {
              code: '42P01',
            }),
          );
        }
        if (query.includes('retail_price')) {
          return Promise.reject(
            Object.assign(new Error('column "retail_price" does not exist'), { code: '42703' }),
          );
        }
        return Promise.resolve([]);
      }),
    } as unknown as Database;

    const response = await resolveMinimalGet('/api/markdown-config', dbMissingSchema);

    expect(response?.status).toBe(200);
    await expect(response?.json()).resolves.toEqual({
      matrices: {
        NO_CREDIT: {
          band1: { percentage: 50, basis: 'cost' },
          band2: { percentage: 60, basis: 'cost' },
          band3: { percentage: 75, basis: 'cost' },
        },
        FULL_CREDIT: {
          band1: { percentage: 20, basis: 'cost' },
          band2: { percentage: 20, basis: 'cost' },
          band3: { percentage: 20, basis: 'cost' },
        },
      },
      matrix: {
        band1: { percentage: 50, basis: 'cost' },
        band2: { percentage: 60, basis: 'cost' },
        band3: { percentage: 75, basis: 'cost' },
      },
      hasRetailData: false,
    });
  });

  it('returns an actionable 503 when saving before the markdown schema is migrated', async () => {
    mockedAuthenticateClerkRequest.mockResolvedValue(authenticatedClerkOrgContext);
    const dbMissingSchema = {
      sql: vi.fn((strings: TemplateStringsArray) => {
        const query = strings.join(' ');
        if (query.includes('FROM users')) {
          return Promise.resolve([{ id: 7, organizationId: 'org_123', role: 'admin' }]);
        }
        if (query.includes('organization_markdown_config') || query.includes('retail_price')) {
          return Promise.reject(
            Object.assign(new Error('relation "organization_markdown_config" does not exist'), {
              code: '42P01',
            }),
          );
        }
        return Promise.resolve([]);
      }),
    } as unknown as Database;

    const response = await resolveMinimalApiRoute(getMinimalRoutes(), {
      request: new Request('https://example.com/api/markdown-config', {
        method: 'PUT',
        body: JSON.stringify({
          band1: { percentage: 50, basis: 'cost' },
          band2: { percentage: 60, basis: 'cost' },
          band3: { percentage: 75, basis: 'cost' },
        }),
      }),
      pathname: '/api/markdown-config',
      method: 'PUT',
      db: dbMissingSchema,
      env,
    });

    expect(response?.status).toBe(503);
  });

  it('returns a 503 (not a misleading 400) when saving retail bands before the retail column exists', async () => {
    mockedAuthenticateClerkRequest.mockResolvedValue(authenticatedClerkOrgContext);
    // products.retail_price missing (migration 0003 not applied). A retail-based
    // save must surface as a 503 "migration not applied", not a 400 telling the
    // admin to upload retail prices (which would be unactionable).
    const dbMissingRetailColumn = {
      sql: vi.fn((strings: TemplateStringsArray) => {
        const query = strings.join(' ');
        if (query.includes('FROM users')) {
          return Promise.resolve([{ id: 7, organizationId: 'org_123', role: 'admin' }]);
        }
        if (query.includes('retail_price')) {
          return Promise.reject(
            Object.assign(new Error('column "retail_price" does not exist'), { code: '42703' }),
          );
        }
        return Promise.resolve([]);
      }),
    } as unknown as Database;

    const response = await resolveMinimalApiRoute(getMinimalRoutes(), {
      request: new Request('https://example.com/api/markdown-config', {
        method: 'PUT',
        body: JSON.stringify({
          band1: { percentage: 40, basis: 'retail' },
          band2: { percentage: 55, basis: 'cost' },
          band3: { percentage: 80, basis: 'retail' },
        }),
      }),
      pathname: '/api/markdown-config',
      method: 'PUT',
      db: dbMissingRetailColumn,
      env,
    });

    expect(response?.status).toBe(503);
  });

  it('returns current subscription details for an authenticated organization', async () => {
    mockedAuthenticateClerkRequest.mockResolvedValue(authenticatedClerkOrgContext);
    const dbWithRows = createAuthenticatedOrgDatabase({
      'FROM subscription_tiers': [
        {
          tier_level: 'professional',
          status: 'active',
          billing_cycle: 'annual',
          current_period_end: '2026-08-01T00:00:00.000Z',
          cancel_at_period_end: false,
        },
      ],
    });

    const response = await resolveMinimalGet('/api/subscription/current', dbWithRows);

    expect(response?.status).toBe(200);
    await expect(response?.json()).resolves.toEqual({
      tierLevel: 'professional',
      status: 'active',
      billingCycle: 'annual',
      currentPeriodEnd: '2026-08-01T00:00:00.000Z',
      cancelAtPeriodEnd: false,
    });
  });

  it('returns organization usage for an authenticated organization', async () => {
    mockedAuthenticateClerkRequest.mockResolvedValue(authenticatedClerkOrgContext);
    // The organization_usage row below is deliberately populated AND
    // deliberately wrong. Before task 3.1.a this endpoint reported those
    // columns verbatim; in production they are written once as literal zeros
    // and never maintained, so every organization saw 0 of its limit. Seeding
    // contradictory values here means the assertion fails if anything ever
    // reads the columns again instead of counting.
    const dbWithRows = createAuthenticatedOrgDatabase(
      {
        'FROM organization_usage': [
          {
            total_skus: 999999,
            active_users: 999999,
            storage_used_bytes: 999999,
            total_inventory_items: 999999,
            max_skus: 1,
            max_users: 1,
            max_inventory_items: 1,
          },
        ],
        'FROM subscription_tiers': [{ tier_level: 'starter' }],
      },
      {
        getUsageCounts: vi.fn().mockResolvedValue({ skus: 42, users: 3, activeExpiries: 84 }),
        getStorageUsedBytes: vi.fn().mockResolvedValue(4096),
      },
    );

    const response = await resolveMinimalGet('/api/organization/usage', dbWithRows);

    expect(response?.status).toBe(200);
    // The frontend ProgressBar consumes a nested { current, limit } shape;
    // a flat number here is what crashed SubscriptionDashboard in production.
    // Every `current` is the live count and every `limit` is the starter-tier
    // entitlement -- neither comes from the row above.
    await expect(response?.json()).resolves.toEqual({
      skus: { current: 42, limit: 5000 },
      users: { current: 3, limit: 3 },
      storage: { current: 4096, limit: 10 * 1024 * 1024 * 1024 },
      inventoryItems: { current: 84, limit: 5000 },
    });
  });

  describe('GET /api/storage-quota/:userId', () => {
    const GIBIBYTE = 1024 * 1024 * 1024;

    it('reports the quota against the organization tier, ignoring the client-supplied one', async () => {
      mockedAuthenticateClerkRequest.mockResolvedValue(authenticatedClerkOrgContext);
      const dbWithRows = createAuthenticatedOrgDatabase(
        { 'FROM subscription_tiers': [{ tier_level: 'professional' }] },
        { getStorageUsedBytes: vi.fn().mockResolvedValue(5 * GIBIBYTE) },
      );

      // `?tier=free` contradicts the organization's actual tier on purpose.
      // Express took the caller's word for it and would answer with the 1 GB
      // free cap; the only caller hardcoded `free`, so every paying
      // organization was measured against the smallest limit in the table. If
      // this ever reports a 1 GB limit again, the client is naming its own
      // quota and this assertion fails.
      const response = await resolveMinimalGet(
        '/api/storage-quota/7',
        dbWithRows,
        '/api/storage-quota/7?tier=free',
      );

      expect(response?.status).toBe(200);
      await expect(response?.json()).resolves.toEqual({
        used: 5 * GIBIBYTE,
        limit: 10 * GIBIBYTE,
        percentageUsed: 50,
        tier: 'professional',
        displayLimit: '10 GB',
        warningThreshold: 80,
        isWarning: false,
      });
    });

    it('flags a warning at exactly the threshold', async () => {
      mockedAuthenticateClerkRequest.mockResolvedValue(authenticatedClerkOrgContext);
      const dbWithRows = createAuthenticatedOrgDatabase(
        { 'FROM subscription_tiers': [{ tier_level: 'professional' }] },
        { getStorageUsedBytes: vi.fn().mockResolvedValue(8 * GIBIBYTE) },
      );

      const response = await resolveMinimalGet('/api/storage-quota/7', dbWithRows);

      expect(response?.status).toBe(200);
      // 80 is inclusive -- `>=`, as Express had it. A strict `>` here would
      // leave the warning silent for exactly the user it was written for.
      await expect(response?.json()).resolves.toMatchObject({
        percentageUsed: 80,
        isWarning: true,
      });
    });

    it('refuses a quota lookup for another user', async () => {
      mockedAuthenticateClerkRequest.mockResolvedValue(authenticatedClerkOrgContext);
      const getStorageUsedBytes = vi.fn().mockResolvedValue(5 * GIBIBYTE);
      const dbWithRows = createAuthenticatedOrgDatabase(
        { 'FROM subscription_tiers': [{ tier_level: 'professional' }] },
        { getStorageUsedBytes },
      );

      // The authenticated user is id 7 (see createAuthenticatedOrgDatabase).
      const response = await resolveMinimalGet('/api/storage-quota/8', dbWithRows);

      expect(response?.status).toBe(403);
      // Refused before the read, not merely filtered out of the answer.
      expect(getStorageUsedBytes).not.toHaveBeenCalled();
    });

    it('answers a non-numeric user id with 400 rather than falling through to 404', async () => {
      mockedAuthenticateClerkRequest.mockResolvedValue(authenticatedClerkOrgContext);
      const dbWithRows = createAuthenticatedOrgDatabase(
        { 'FROM subscription_tiers': [{ tier_level: 'professional' }] },
        { getStorageUsedBytes: vi.fn().mockResolvedValue(0) },
      );

      // Pins the route pattern itself: it matches `[^/]+`, not `\d+`, so a bad
      // id reaches the handler and gets Express's 400. Tightening the regex to
      // `\d+` would turn this into a route miss -- a 404 -- and silently change
      // the documented error contract.
      const response = await resolveMinimalGet('/api/storage-quota/not-a-number', dbWithRows);

      expect(response?.status).toBe(400);
    });

    it('registers the storage-quota route used by StorageQuotaWarning', () => {
      expect(getMinimalRoutes()).toEqual(
        expect.arrayContaining([expect.arrayContaining(['GET', /^\/api\/storage-quota\/[^/]+$/])]),
      );
    });
  });

  describe('billing routes (3.1.p)', () => {
    const billingRoutes = [
      'POST /api/subscription/create-checkout-session',
      'POST /api/subscription/cancel',
      'POST /api/subscription/create-portal-session',
    ];

    it.each(billingRoutes)('registers %s', (spec) => {
      // These were not merely unported: all three have live frontend callers
      // (TrialUpgradeFlow, SubscriptionSettingsPage, ManageSubscriptionButton)
      // that reach the Worker through buildApiUrl, so upgrade, cancel and
      // "manage billing" were answering 404 to real users.
      const [method, path] = spec.split(' ');
      expect(getMinimalRoutes()).toEqual(
        expect.arrayContaining([expect.arrayContaining([method, path])]),
      );
    });

    it('does not register convert-trial, which is retired', () => {
      // No caller. The 2.1 matrix cited TrialUpgradeFlow.tsx:188 as its
      // consumer, but that line calls create-checkout-session; the only
      // `convert-trial` match in the frontend is the string "Failed to convert
      // trial" in an error branch at :203. Retiring removes a
      // payment-method-taking, Stripe-mutating endpoint nothing exercises.
      const paths = getMinimalRoutes().map((route) => String(route[1]));
      expect(paths).not.toContain('/api/subscription/convert-trial');
    });

    it('refuses an unauthenticated billing request before reaching Stripe', async () => {
      mockedAuthenticateClerkRequest.mockResolvedValue(
        new Response(JSON.stringify({ error: 'Unauthorized' }), { status: 401 }) as never,
      );
      const fetchSpy = vi.fn();
      vi.stubGlobal('fetch', fetchSpy);

      const response = await resolveMinimalApiRoute(getMinimalRoutes(), {
        request: new Request('https://example.com/api/subscription/cancel', {
          method: 'POST',
          body: '{}',
        }),
        pathname: '/api/subscription/cancel',
        method: 'POST',
        db: createAuthenticatedOrgDatabase({}),
        env,
      });

      expect(response?.status).toBe(401);
      expect(fetchSpy).not.toHaveBeenCalled();
      vi.unstubAllGlobals();
    });
  });

  describe('GET /api/products/export-excess', () => {
    const tierRows = { 'FROM subscription_tiers': [{ tier_level: 'free' }] };
    const excessRow = {
      id: 12,
      sku: 'SKU-12',
      name: 'Baked Beans',
      barcode: 'BAR-12',
      costPrice: 1.5,
      createdAt: '2026-01-01T00:00:00.000Z',
      inventoryCount: 0,
    };

    it('counts SKUs live rather than reading the frozen usage counter', async () => {
      mockedAuthenticateClerkRequest.mockResolvedValue(authenticatedClerkOrgContext);
      const countProducts = vi.fn().mockResolvedValue(502);
      const findExcessProducts = vi.fn().mockResolvedValue([excessRow]);
      const dbWithRows = createAuthenticatedOrgDatabase(tierRows, {
        countProducts,
        findExcessProducts,
      });

      const response = await resolveMinimalGet('/api/products/export-excess', dbWithRows);

      expect(response?.status).toBe(200);
      await expect(response?.json()).resolves.toEqual({
        metadata: {
          organizationId: 'org_123',
          tier: 'free',
          maxSkus: 500,
          currentSkus: 502,
          excessCount: 2,
        },
        products: [excessRow],
      });
      // The counter column Express read (`organization_usage.total_skus`) is
      // maintained by no Worker write path, so reading it would report 0 here
      // and tell a locked-out customer they have nothing to export.
      expect(countProducts).toHaveBeenCalledWith('org_123');
      expect(findExcessProducts).toHaveBeenCalledWith('org_123', 500);
    });

    it('reports an empty export without querying when the organization is within its cap', async () => {
      mockedAuthenticateClerkRequest.mockResolvedValue(authenticatedClerkOrgContext);
      const findExcessProducts = vi.fn();
      const dbWithRows = createAuthenticatedOrgDatabase(tierRows, {
        countProducts: vi.fn().mockResolvedValue(12),
        findExcessProducts,
      });

      const response = await resolveMinimalGet('/api/products/export-excess', dbWithRows);

      expect(response?.status).toBe(200);
      await expect(response?.json()).resolves.toMatchObject({
        metadata: { currentSkus: 12, excessCount: 0 },
        products: [],
      });
      expect(findExcessProducts).not.toHaveBeenCalled();
    });

    it('serves CSV for ?format=csv, as an attachment with the published headers', async () => {
      mockedAuthenticateClerkRequest.mockResolvedValue(authenticatedClerkOrgContext);
      const dbWithRows = createAuthenticatedOrgDatabase(tierRows, {
        countProducts: vi.fn().mockResolvedValue(501),
        findExcessProducts: vi.fn().mockResolvedValue([excessRow]),
      });

      const response = await resolveMinimalGet(
        '/api/products/export-excess',
        dbWithRows,
        '/api/products/export-excess?format=csv',
      );

      expect(response?.status).toBe(200);
      expect(response?.headers.get('Content-Type')).toContain('text/csv');
      expect(response?.headers.get('Content-Disposition')).toBe(
        'attachment; filename="excess-products-org_123.csv"',
      );
      // The header row is published in docs/tier-downgrade-guide.md, so it is a
      // contract. Note there is no `category` column -- the guide promised one
      // that has never existed on `products` in any migration.
      const body = await response?.text();
      expect(body?.split('\r\n')[0]).toBe('id,sku,name,barcode,costPrice,createdAt,inventoryCount');
      expect(body?.split('\r\n')[1]).toBe(
        '12,SKU-12,Baked Beans,BAR-12,1.5,2026-01-01T00:00:00.000Z,0',
      );
    });

    it('serves CSV for an Accept: text/csv request', async () => {
      mockedAuthenticateClerkRequest.mockResolvedValue(authenticatedClerkOrgContext);
      const dbWithRows = createAuthenticatedOrgDatabase(tierRows, {
        countProducts: vi.fn().mockResolvedValue(501),
        findExcessProducts: vi.fn().mockResolvedValue([excessRow]),
      });

      const response = await resolveMinimalApiRoute(getMinimalRoutes(), {
        request: new Request('https://example.com/api/products/export-excess', {
          headers: { Accept: 'text/csv' },
        }),
        pathname: '/api/products/export-excess',
        method: 'GET',
        db: dbWithRows,
        env,
      });

      expect(response?.headers.get('Content-Type')).toContain('text/csv');
    });

    it('neutralizes a product name that would evaluate as a spreadsheet formula', async () => {
      mockedAuthenticateClerkRequest.mockResolvedValue(authenticatedClerkOrgContext);
      // `POST /api/products` stores `name` verbatim -- it reaches neither
      // upload parser -- so the export cannot assume its inputs were escaped
      // on the way in.
      const dbWithRows = createAuthenticatedOrgDatabase(tierRows, {
        countProducts: vi.fn().mockResolvedValue(501),
        findExcessProducts: vi
          .fn()
          .mockResolvedValue([{ ...excessRow, name: '=HYPERLINK("http://evil")' }]),
      });

      const response = await resolveMinimalGet(
        '/api/products/export-excess',
        dbWithRows,
        '/api/products/export-excess?format=csv',
      );

      const body = await response?.text();
      expect(body).toContain('"\'=HYPERLINK(""http://evil"")"');
      expect(body).not.toContain(',=HYPERLINK');
    });

    it('exports a negative cost price as a number, not as escaped text', async () => {
      mockedAuthenticateClerkRequest.mockResolvedValue(authenticatedClerkOrgContext);
      // The Worker's create path has no `nonnegative` check -- Express's
      // productSchema did (`backend/src/schemas/index.ts:101`) -- so negative
      // cost prices are reachable. `-` is a formula prefix, so escaping every
      // field indiscriminately would write `'-5.99` into a file the guide calls
      // a backup. Found by review on PR #529.
      const dbWithRows = createAuthenticatedOrgDatabase(tierRows, {
        countProducts: vi.fn().mockResolvedValue(501),
        findExcessProducts: vi.fn().mockResolvedValue([{ ...excessRow, costPrice: -5.99 }]),
      });

      const response = await resolveMinimalGet(
        '/api/products/export-excess',
        dbWithRows,
        '/api/products/export-excess?format=csv',
      );

      const body = await response?.text();
      expect(body?.split('\r\n')[1]).toContain(',-5.99,');
      expect(body).not.toContain("'-5.99");
    });

    it('registers the export route documented in the tier-downgrade guide', () => {
      // No code call site exists in either frontend: the consumer is a customer
      // following docs/tier-downgrade-guide.md. Nothing else would notice this
      // route disappearing (2.5 Finding 26).
      expect(getMinimalRoutes()).toEqual(
        expect.arrayContaining([expect.arrayContaining(['GET', '/api/products/export-excess'])]),
      );
    });
  });

  describe('DELETE /api/products/:id', () => {
    const resolveDelete = (pathname: string, database: Database) =>
      resolveMinimalApiRoute(getMinimalRoutes(), {
        request: new Request(`https://example.com${pathname}`, { method: 'DELETE' }),
        pathname,
        method: 'DELETE',
        db: database,
        env,
      });

    it('deletes a product that nothing references', async () => {
      mockedAuthenticateClerkRequest.mockResolvedValue(authenticatedClerkOrgContext);
      const deleteProduct = vi.fn().mockResolvedValue({ outcome: 'deleted' });
      const database = createAuthenticatedOrgDatabase({}, { deleteProduct });

      const response = await resolveDelete('/api/products/12', database);

      expect(response?.status).toBe(200);
      await expect(response?.json()).resolves.toEqual({
        message: 'Product deleted successfully',
      });
      expect(deleteProduct).toHaveBeenCalledWith('org_123', 12);
    });

    it('answers 404 when the product is absent or belongs to another organization', async () => {
      mockedAuthenticateClerkRequest.mockResolvedValue(authenticatedClerkOrgContext);
      const database = createAuthenticatedOrgDatabase(
        {},
        { deleteProduct: vi.fn().mockResolvedValue({ outcome: 'not_found' }) },
      );

      const response = await resolveDelete('/api/products/12', database);

      expect(response?.status).toBe(404);
    });

    it('answers 409 naming the inventory count, not Express 500', async () => {
      mockedAuthenticateClerkRequest.mockResolvedValue(authenticatedClerkOrgContext);
      const database = createAuthenticatedOrgDatabase(
        {},
        { deleteProduct: vi.fn().mockResolvedValue({ outcome: 'blocked', inventoryCount: 3 }) },
      );

      const response = await resolveDelete('/api/products/12', database);

      expect(response?.status).toBe(409);
      await expect(response?.json()).resolves.toEqual({
        error:
          'This product still has open expiry entries (3), so it cannot be removed. Delete or mark them sold on Expiry entries, or process past-date ones on Expired items.',
        inventoryCount: 3,
      });
    });

    it('refuses a team member without removing anything', async () => {
      mockedAuthenticateClerkRequest.mockResolvedValue(authenticatedClerkOrgContext);
      const deleteProduct = vi.fn();
      const database = {
        deleteProduct,
        sql: vi.fn(() =>
          Promise.resolve([{ id: 7, organizationId: 'org_123', role: 'team_member' }]),
        ),
      } as unknown as Database;

      const response = await resolveDelete('/api/products/12', database);

      expect(response?.status).toBe(403);
      expect(deleteProduct).not.toHaveBeenCalled();
    });

    it('answers a non-numeric id with 400 rather than falling through to 404', async () => {
      mockedAuthenticateClerkRequest.mockResolvedValue(authenticatedClerkOrgContext);
      const deleteProduct = vi.fn();
      const database = createAuthenticatedOrgDatabase({}, { deleteProduct });

      // Pins the route pattern: `[^/]+`, not `\d+`, so a bad id reaches the
      // handler and gets Express's 400 instead of missing every route.
      const response = await resolveDelete('/api/products/not-a-number', database);

      expect(response?.status).toBe(400);
      expect(deleteProduct).not.toHaveBeenCalled();
    });

    it('does not let a DELETE reach the export-excess route', async () => {
      mockedAuthenticateClerkRequest.mockResolvedValue(authenticatedClerkOrgContext);
      const deleteProduct = vi.fn();
      const database = createAuthenticatedOrgDatabase({}, { deleteProduct });

      // The loose `[^/]+` id pattern also matches `/api/products/export-excess`.
      // That is intended -- the export route is GET-only, so a DELETE to it is
      // a bad product id and 400 is the honest answer -- but it must not run a
      // delete for a product named after the route.
      const response = await resolveDelete('/api/products/export-excess', database);

      expect(response?.status).toBe(400);
      expect(deleteProduct).not.toHaveBeenCalled();
    });

    it('registers the delete route documented in the tier-downgrade guide', () => {
      expect(getMinimalRoutes()).toEqual(
        expect.arrayContaining([expect.arrayContaining(['DELETE', /^\/api\/products\/[^/]+$/])]),
      );
    });
  });

  describe('PUT /api/products/:id', () => {
    const resolvePut = (pathname: string, body: unknown, database: Database) =>
      resolveMinimalApiRoute(getMinimalRoutes(), {
        request: new Request(`https://example.com${pathname}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: typeof body === 'string' ? body : JSON.stringify(body),
        }),
        pathname,
        method: 'PUT',
        db: database,
        env,
      });

    const updatedProduct = {
      id: 12,
      name: 'Renamed',
      barcode: '12345678',
      sku: 'SKU-1',
      costPrice: 4.5,
      notes: '',
      createdAt: new Date('2026-01-01T00:00:00Z'),
      updatedAt: new Date('2026-09-25T00:00:00Z'),
    };

    it('passes only the supplied fields through to the update', async () => {
      mockedAuthenticateClerkRequest.mockResolvedValue(authenticatedClerkOrgContext);
      const updateProduct = vi.fn().mockResolvedValue(updatedProduct);
      const database = createAuthenticatedOrgDatabase({}, { updateProduct });

      const response = await resolvePut('/api/products/12', { name: 'Renamed' }, database);

      expect(response?.status).toBe(200);
      // Exact argument, not `objectContaining`: a handler that forwarded
      // `{ name, barcode: undefined, ... }` would overwrite nothing today but
      // would the moment `db.updateProduct` stopped coalescing, and this is the
      // assertion that would notice.
      expect(updateProduct).toHaveBeenCalledWith('org_123', 12, { name: 'Renamed' });
    });

    it('refuses blanking the barcode or the name', async () => {
      // Without the unconditional empty guard in the shared validator, '' is a
      // present string, so it survived the permissive identifier mode and was
      // written straight through -- `COALESCE('', barcode)` is '', because
      // COALESCE only falls back on NULL. That let this route produce a product
      // with no scan key, invisible to every by-barcode lookup, in a state the
      // create route refuses outright.
      mockedAuthenticateClerkRequest.mockResolvedValue(authenticatedClerkOrgContext);
      const updateProduct = vi.fn();
      const database = createAuthenticatedOrgDatabase({}, { updateProduct });

      expect((await resolvePut('/api/products/12', { barcode: '' }, database))?.status).toBe(400);
      expect((await resolvePut('/api/products/12', { name: '' }, database))?.status).toBe(400);
      expect(updateProduct).not.toHaveBeenCalled();
    });

    it('still allows a short legacy barcode to be edited', async () => {
      // The guard above must refuse absence without refusing brevity: a row
      // holding a four-digit PLU has to stay editable, which is the whole
      // reason the length floor is off by default.
      mockedAuthenticateClerkRequest.mockResolvedValue(authenticatedClerkOrgContext);
      const updateProduct = vi.fn().mockResolvedValue(updatedProduct);
      const database = createAuthenticatedOrgDatabase({}, { updateProduct });

      const response = await resolvePut('/api/products/12', { barcode: '4011' }, database);

      expect(response?.status).toBe(200);
      expect(updateProduct).toHaveBeenCalledWith('org_123', 12, { barcode: '4011' });
    });

    it('refuses a negative cost price before it reaches the database', async () => {
      // Issue #530. The Worker accepted this where Express refused it, and a
      // negative cost_price is summed as a signed value by the loss reports.
      mockedAuthenticateClerkRequest.mockResolvedValue(authenticatedClerkOrgContext);
      const updateProduct = vi.fn();
      const database = createAuthenticatedOrgDatabase({}, { updateProduct });

      const response = await resolvePut('/api/products/12', { costPrice: -5 }, database);

      expect(response?.status).toBe(400);
      expect(updateProduct).not.toHaveBeenCalled();
    });

    it('refuses a cost price above the ceiling', async () => {
      mockedAuthenticateClerkRequest.mockResolvedValue(authenticatedClerkOrgContext);
      const updateProduct = vi.fn();
      const database = createAuthenticatedOrgDatabase({}, { updateProduct });

      const response = await resolvePut('/api/products/12', { costPrice: 10001 }, database);

      expect(response?.status).toBe(400);
      expect(updateProduct).not.toHaveBeenCalled();
    });

    it('coerces the string cost price rather than storing zero', async () => {
      mockedAuthenticateClerkRequest.mockResolvedValue(authenticatedClerkOrgContext);
      const updateProduct = vi.fn().mockResolvedValue(updatedProduct);
      const database = createAuthenticatedOrgDatabase({}, { updateProduct });

      await resolvePut('/api/products/12', { costPrice: '12.50' }, database);

      expect(updateProduct).toHaveBeenCalledWith('org_123', 12, { costPrice: 12.5 });
    });

    it('answers 404 when the product is absent or belongs to another organization', async () => {
      mockedAuthenticateClerkRequest.mockResolvedValue(authenticatedClerkOrgContext);
      const database = createAuthenticatedOrgDatabase(
        {},
        { updateProduct: vi.fn().mockResolvedValue(null) },
      );

      // 404 and not 403 for the cross-tenant case: a 403 confirms the id
      // exists, which is a cross-tenant leak when ids are sequential.
      const response = await resolvePut('/api/products/12', { name: 'x' }, database);

      expect(response?.status).toBe(404);
    });

    it('answers 409 on a barcode or sku collision', async () => {
      mockedAuthenticateClerkRequest.mockResolvedValue(authenticatedClerkOrgContext);
      const conflict = Object.assign(new Error('duplicate key'), { code: '23505' });
      const database = createAuthenticatedOrgDatabase(
        {},
        { updateProduct: vi.fn().mockRejectedValue(conflict) },
      );

      const response = await resolvePut('/api/products/12', { barcode: '12345678' }, database);

      expect(response?.status).toBe(409);
    });

    it('answers 400 for a body naming no updatable field', async () => {
      mockedAuthenticateClerkRequest.mockResolvedValue(authenticatedClerkOrgContext);
      const updateProduct = vi.fn();
      const database = createAuthenticatedOrgDatabase({}, { updateProduct });

      // Deliberate divergence: Express's service returns null for an empty
      // change set and its controller renders that as 404 "Product not found"
      // -- on a row it fetched and confirmed exists two lines earlier.
      const response = await resolvePut('/api/products/12', { retailPrice: 3 }, database);

      expect(response?.status).toBe(400);
      expect(updateProduct).not.toHaveBeenCalled();
    });

    it('answers 400 for a malformed body rather than throwing', async () => {
      mockedAuthenticateClerkRequest.mockResolvedValue(authenticatedClerkOrgContext);
      const updateProduct = vi.fn();
      const database = createAuthenticatedOrgDatabase({}, { updateProduct });

      for (const body of ['not json', '[]', '"a string"']) {
        const response = await resolvePut('/api/products/12', body, database);
        expect(response?.status, body).toBe(400);
      }
      expect(updateProduct).not.toHaveBeenCalled();
    });

    it('answers a non-numeric id with 400 rather than falling through to 404', async () => {
      mockedAuthenticateClerkRequest.mockResolvedValue(authenticatedClerkOrgContext);
      const updateProduct = vi.fn();
      const database = createAuthenticatedOrgDatabase({}, { updateProduct });

      const response = await resolvePut('/api/products/not-a-number', { name: 'x' }, database);

      expect(response?.status).toBe(400);
      expect(updateProduct).not.toHaveBeenCalled();
    });

    it('does not let a PUT reach the export-excess route', async () => {
      mockedAuthenticateClerkRequest.mockResolvedValue(authenticatedClerkOrgContext);
      const updateProduct = vi.fn();
      const database = createAuthenticatedOrgDatabase({}, { updateProduct });

      const response = await resolvePut('/api/products/export-excess', { name: 'x' }, database);

      expect(response?.status).toBe(400);
      expect(updateProduct).not.toHaveBeenCalled();
    });

    it('requires authentication', async () => {
      // An unauthenticated request is a 401 *Response* from
      // `authenticateClerkRequest`, not a null -- mocking null models a state
      // the real function never produces and crashes the handler instead of
      // testing it.
      mockedAuthenticateClerkRequest.mockResolvedValue(
        new Response(JSON.stringify({ error: 'Unauthorized' }), { status: 401 }) as never,
      );
      const updateProduct = vi.fn();
      const database = createAuthenticatedOrgDatabase({}, { updateProduct });

      const response = await resolvePut('/api/products/12', { name: 'x' }, database);

      expect(response?.status).toBe(401);
      expect(updateProduct).not.toHaveBeenCalled();
    });
  });

  it('loads supplier credit read data from the authenticated organization', async () => {
    mockedAuthenticateClerkRequest.mockResolvedValue(authenticatedClerkOrgContext);
    const dbWithSupplierCredits = {
      sql: vi.fn((strings: TemplateStringsArray) => {
        const query = strings.join(' ');
        if (query.includes('FROM users')) {
          return Promise.resolve([{ id: 7, organizationId: 'org_123', role: 'admin' }]);
        }
        return Promise.resolve([]);
      }),
      listSuppliers: vi.fn().mockResolvedValue([{ id: 1, name: 'Blackmores' }]),
      getClaimablePool: vi.fn().mockResolvedValue([{ supplierId: 1, items: [] }]),
      getRecoveryReport: vi
        .fn()
        .mockResolvedValue({ outstandingValue: 0, unclaimedValue: 0, suppliers: [] }),
      listCreditClaims: vi.fn().mockResolvedValue([{ id: 12, status: 'SENT' }]),
    } as unknown as Database;

    const suppliers = await resolveMinimalGet(
      '/api/supplier-credits/suppliers',
      dbWithSupplierCredits,
    );
    const pool = await resolveMinimalGet(
      '/api/supplier-credits/claimable-pool',
      dbWithSupplierCredits,
    );
    const report = await resolveMinimalGet(
      '/api/supplier-credits/recovery-report',
      dbWithSupplierCredits,
    );
    const claims = await resolveMinimalGet(
      '/api/supplier-credits/claims',
      dbWithSupplierCredits,
      '/api/supplier-credits/claims?view=open',
    );

    expect(suppliers?.status).toBe(200);
    expect(pool?.status).toBe(200);
    expect(report?.status).toBe(200);
    expect(claims?.status).toBe(200);
    expect(dbWithSupplierCredits.listSuppliers).toHaveBeenCalledWith('org_123');
    expect(dbWithSupplierCredits.getClaimablePool).toHaveBeenCalledWith('org_123');
    expect(dbWithSupplierCredits.getRecoveryReport).toHaveBeenCalledWith('org_123');
    expect(dbWithSupplierCredits.listCreditClaims).toHaveBeenCalledWith('org_123', [
      'DRAFT',
      'SENDING',
      'SENT',
      'ACKNOWLEDGED',
    ]);
  });

  it('allows a team member to create a bare supplier', async () => {
    mockedAuthenticateClerkRequest.mockResolvedValue(authenticatedClerkOrgContext);
    const createSupplier = vi.fn().mockResolvedValue({
      id: 11,
      name: 'Bare Supplier',
      creditPolicyNote: '',
      policyUpdatedAt: null,
    });
    const database = {
      sql: vi.fn().mockResolvedValue([{ id: 7, organizationId: 'org_123', role: 'team_member' }]),
      createSupplier,
    } as unknown as Database;

    const response = await resolveMinimalApiRoute(getMinimalRoutes(), {
      request: new Request('https://example.com/api/supplier-credits/suppliers', {
        method: 'POST',
        body: JSON.stringify({ name: '  Bare Supplier  ' }),
      }),
      pathname: '/api/supplier-credits/suppliers',
      method: 'POST',
      db: database,
      env,
    });

    expect(response?.status).toBe(201);
    expect(createSupplier).toHaveBeenCalledWith(
      'org_123',
      expect.objectContaining({
        name: 'Bare Supplier',
        creditType: 'NONE',
        creditPolicyNote: '',
        followUpDays: 7,
        policyUpdatedAt: null,
      }),
    );
  });

  it('rejects an unknown supplier credit type before writing', async () => {
    mockedAuthenticateClerkRequest.mockResolvedValue(authenticatedClerkOrgContext);
    const createSupplier = vi.fn();
    const database = {
      sql: vi.fn().mockResolvedValue([{ id: 7, organizationId: 'org_123', role: 'admin' }]),
      createSupplier,
    } as unknown as Database;

    const response = await resolveMinimalApiRoute(getMinimalRoutes(), {
      request: new Request('https://example.com/api/supplier-credits/suppliers', {
        method: 'POST',
        body: JSON.stringify({ name: 'Supplier', creditType: 'PARTIAL' }),
      }),
      pathname: '/api/supplier-credits/suppliers',
      method: 'POST',
      db: database,
      env,
    });

    expect(response?.status).toBe(400);
    expect(createSupplier).not.toHaveBeenCalled();
  });

  it('forbids a changed policy for a non-admin before writing', async () => {
    mockedAuthenticateClerkRequest.mockResolvedValue(authenticatedClerkOrgContext);
    const createSupplier = vi.fn();
    const database = {
      sql: vi.fn().mockResolvedValue([{ id: 7, organizationId: 'org_123', role: 'team_member' }]),
      createSupplier,
    } as unknown as Database;

    const response = await resolveMinimalApiRoute(getMinimalRoutes(), {
      request: new Request('https://example.com/api/supplier-credits/suppliers', {
        method: 'POST',
        body: JSON.stringify({
          name: 'Policy Supplier',
          creditPolicyNote: 'Return monthly',
          contactPhone: '02 1234 5678',
        }),
      }),
      pathname: '/api/supplier-credits/suppliers',
      method: 'POST',
      db: database,
      env,
    });

    expect(response?.status).toBe(403);
    expect(createSupplier).not.toHaveBeenCalled();
  });

  it('returns structured 422 field errors for an invalid admin policy', async () => {
    mockedAuthenticateClerkRequest.mockResolvedValue(authenticatedClerkOrgContext);
    const createSupplier = vi.fn();
    const database = {
      sql: vi.fn().mockResolvedValue([{ id: 7, organizationId: 'org_123', role: 'org:admin' }]),
      createSupplier,
    } as unknown as Database;

    const response = await resolveMinimalApiRoute(getMinimalRoutes(), {
      request: new Request('https://example.com/api/supplier-credits/suppliers', {
        method: 'POST',
        body: JSON.stringify({ name: 'Policy Supplier', creditPolicyNote: 'Return monthly' }),
      }),
      pathname: '/api/supplier-credits/suppliers',
      method: 'POST',
      db: database,
      env,
    });

    expect(response?.status).toBe(422);
    await expect(response?.json()).resolves.toEqual({
      code: 'POLICY_VALIDATION_ERROR',
      message: 'Supplier policy is invalid',
      statusCode: 422,
      errors: [
        { field: 'contact', message: 'Add a contact email, phone, or representative email' },
      ],
    });
    expect(createSupplier).not.toHaveBeenCalled();
  });

  it('matches Express supplier field boundaries in Worker create validation', async () => {
    mockedAuthenticateClerkRequest.mockResolvedValue(authenticatedClerkOrgContext);
    const createSupplier = vi.fn().mockImplementation((_organizationId, data) =>
      Promise.resolve({
        id: 9,
        ...data,
      }),
    );
    const database = {
      sql: vi.fn().mockResolvedValue([{ id: 7, organizationId: 'org_123', role: 'org:admin' }]),
      createSupplier,
    } as unknown as Database;

    const validZeroCredit = await resolveMinimalApiRoute(getMinimalRoutes(), {
      request: new Request('https://example.com/api/supplier-credits/suppliers', {
        method: 'POST',
        body: JSON.stringify({
          name: 'Policy Supplier',
          contactPhone: '02 1234 5678',
          creditPolicyNote: 'No credit is issued',
          policyWriteOffQty: 1,
          policyCreditQty: 0,
          followUpDays: 365,
        }),
      }),
      pathname: '/api/supplier-credits/suppliers',
      method: 'POST',
      db: database,
      env,
    });

    expect(validZeroCredit?.status).toBe(201);
    expect(createSupplier).toHaveBeenCalledOnce();

    for (const body of [
      { name: 'x'.repeat(121) },
      { name: '<b>Policy Supplier</b>' },
      { name: 'Policy Supplier', followUpDays: 366 },
    ]) {
      const response = await resolveMinimalApiRoute(getMinimalRoutes(), {
        request: new Request('https://example.com/api/supplier-credits/suppliers', {
          method: 'POST',
          body: JSON.stringify(body),
        }),
        pathname: '/api/supplier-credits/suppliers',
        method: 'POST',
        db: database,
        env,
      });

      expect(response?.status).toBe(400);
    }
    expect(createSupplier).toHaveBeenCalledOnce();
  });

  it('rejects an empty Worker PATCH like the Express partial-update schema', async () => {
    mockedAuthenticateClerkRequest.mockResolvedValue(authenticatedClerkOrgContext);
    const updateSupplier = vi.fn();
    const database = {
      sql: vi.fn().mockResolvedValue([{ id: 7, organizationId: 'org_123', role: 'admin' }]),
      findSupplier: vi.fn(),
      updateSupplier,
    } as unknown as Database;

    const response = await resolveMinimalApiRoute(getMinimalRoutes(), {
      request: new Request('https://example.com/api/supplier-credits/suppliers/4', {
        method: 'PATCH',
        body: JSON.stringify({}),
      }),
      pathname: '/api/supplier-credits/suppliers/4',
      method: 'PATCH',
      db: database,
      env,
    });

    expect(response?.status).toBe(400);
    expect(database.findSupplier).not.toHaveBeenCalled();
    expect(updateSupplier).not.toHaveBeenCalled();
  });

  it('matches the Express bulk brand-name length limit before database work', async () => {
    mockedAuthenticateClerkRequest.mockResolvedValue(authenticatedClerkOrgContext);
    const bulkLinkProducts = vi.fn();
    const database = {
      sql: vi.fn().mockResolvedValue([{ id: 7, organizationId: 'org_123', role: 'admin' }]),
      bulkLinkProducts,
    } as unknown as Database;

    const response = await resolveMinimalApiRoute(getMinimalRoutes(), {
      request: new Request('https://example.com/api/supplier-credits/brands/bulk-link', {
        method: 'POST',
        body: JSON.stringify({ brandName: 'x'.repeat(161), productIds: [1] }),
      }),
      pathname: '/api/supplier-credits/brands/bulk-link',
      method: 'POST',
      db: database,
      env,
    });

    expect(response?.status).toBe(422);
    expect(bulkLinkProducts).not.toHaveBeenCalled();
  });

  it('allows a normalized unchanged PATCH for a team member without a timestamp bump', async () => {
    mockedAuthenticateClerkRequest.mockResolvedValue(authenticatedClerkOrgContext);
    const existing = {
      id: 4,
      name: 'Supplier',
      contactEmail: 'claims@example.com',
      contactPhone: null,
      creditPolicyNote: 'Return monthly',
      policyWriteOffQty: 3,
      policyCreditQty: 1,
      followUpDays: 7,
      representativeName: null,
      representativeEmail: null,
      policyUpdatedAt: '2026-07-01T00:00:00.000Z',
    };
    const updateSupplier = vi.fn().mockResolvedValue(existing);
    const database = {
      sql: vi.fn().mockResolvedValue([{ id: 7, organizationId: 'org_123', role: 'team_member' }]),
      findSupplier: vi.fn().mockResolvedValue(existing),
      updateSupplier,
    } as unknown as Database;

    const response = await resolveMinimalApiRoute(getMinimalRoutes(), {
      request: new Request('https://example.com/api/supplier-credits/suppliers/4', {
        method: 'PATCH',
        body: JSON.stringify({ creditPolicyNote: '  Return monthly  ' }),
      }),
      pathname: '/api/supplier-credits/suppliers/4',
      method: 'PATCH',
      db: database,
      env,
    });

    expect(response?.status).toBe(200);
    expect(updateSupplier).toHaveBeenCalledWith(
      'org_123',
      4,
      expect.objectContaining({
        creditPolicyNote: 'Return monthly',
        policyUpdatedAt: existing.policyUpdatedAt,
      }),
    );
  });

  it('rejects a raw 501-item bulk request before database work', async () => {
    mockedAuthenticateClerkRequest.mockResolvedValue(authenticatedClerkOrgContext);
    const bulkAttachSupplier = vi.fn();
    const database = {
      sql: vi.fn().mockResolvedValue([{ id: 7, organizationId: 'org_123', role: 'admin' }]),
      bulkAttachSupplier,
    } as unknown as Database;

    const response = await resolveMinimalApiRoute(getMinimalRoutes(), {
      request: new Request('https://example.com/api/supplier-credits/policy-review/bulk-attach', {
        method: 'POST',
        body: JSON.stringify({ supplierId: 4, brandIds: Array.from({ length: 501 }, () => 10) }),
      }),
      pathname: '/api/supplier-credits/policy-review/bulk-attach',
      method: 'POST',
      db: database,
      env,
    });

    expect(response?.status).toBe(422);
    expect(bulkAttachSupplier).not.toHaveBeenCalled();
  });

  // The three `normalizeRole(...) !== ROLES.ADMIN` gates in index-minimal.ts are the
  // only live consumers of constants/roles.ts. The supplier-policy write gate is
  // covered above ('forbids a changed policy for a non-admin before writing'); these
  // two cover the remaining gates, which had no test before task 3.1.0.
  // Task 3.1.a / #471. The tier cap itself is enforced inside the INSERT and is
  // covered against real SQL in database.usage-limits.pglite.node.test.ts; what
  // these assert is the route contract on top of it -- that a refusal from the
  // database layer becomes a 402 naming the limit rather than a 500 or a
  // success with a null body.
  const tierDatabase = (
    tierLevel: string,
    overrides: Partial<Record<keyof Database, unknown>>,
  ): Database =>
    ({
      sql: vi.fn((strings: TemplateStringsArray) => {
        const query = strings.join(' ');
        if (query.includes('FROM users')) {
          return Promise.resolve([{ id: 7, organizationId: 'org_123', role: 'admin' }]);
        }
        if (query.includes('FROM subscription_tiers')) {
          return Promise.resolve([{ tier_level: tierLevel }]);
        }
        return Promise.resolve([]);
      }),
      ...overrides,
    }) as unknown as Database;

  const resolveCreate = (body: unknown, database: Database) =>
    resolveMinimalApiRoute(getMinimalRoutes(), {
      request: new Request('https://example.com/api/products', {
        method: 'POST',
        body: JSON.stringify(body),
      }),
      pathname: '/api/products',
      method: 'POST',
      db: database,
      env,
    });

  it('refuses a product create with a negative cost price', async () => {
    // Issue #530, on the path that actually has a caller: ScanPage's
    // "add new product" form. Express refused this with a 400 through
    // `validateRequest(productSchema)`; the cutover kept neither the schema nor
    // the middleware, and a negative cost_price is summed as a signed value by
    // the loss reports.
    mockedAuthenticateClerkRequest.mockResolvedValue(authenticatedClerkOrgContext);
    const createProduct = vi.fn();
    const database = tierDatabase('free', { createProduct });

    const response = await resolveCreate(
      { barcode: 'BAR-1', name: 'Milk', costPrice: -5 },
      database,
    );

    expect(response?.status).toBe(400);
    expect(createProduct).not.toHaveBeenCalled();
  });

  it('stores a string cost price as its number, not as zero', async () => {
    mockedAuthenticateClerkRequest.mockResolvedValue(authenticatedClerkOrgContext);
    const createProduct = vi.fn().mockResolvedValue({ id: 1 });
    const database = tierDatabase('free', { createProduct });

    // The handler previously read `typeof costPrice === 'number' ? costPrice : 0`,
    // so a client sending the string form created a product costing zero, with
    // no error anywhere -- and every markdown and loss figure computed from it
    // was then wrong.
    await resolveCreate({ barcode: 'BAR-1', name: 'Milk', costPrice: '12.50' }, database);

    expect(createProduct).toHaveBeenCalledWith(
      'org_123',
      expect.objectContaining({ costPrice: 12.5 }),
      expect.anything(),
    );
  });

  it('accepts a short barcode, which Express would have refused', async () => {
    // Pins the deliberate non-port. `4011` is the PLU for a loose banana; the
    // 8-character floor in Express's schema would refuse it. The Worker, not
    // Express, has served this route since cutover, so enforcing that floor now
    // would be a new restriction rather than a restoration.
    mockedAuthenticateClerkRequest.mockResolvedValue(authenticatedClerkOrgContext);
    const createProduct = vi.fn().mockResolvedValue({ id: 1 });
    const database = tierDatabase('free', { createProduct });

    const response = await resolveCreate({ barcode: '4011', name: 'Banana' }, database);

    expect(response?.status).toBe(201);
    expect(createProduct).toHaveBeenCalled();
  });

  it('answers 400, not 500, for a create body that is not a JSON object', async () => {
    // The create handler read `(await request.json())` bare, so a syntactically
    // invalid body threw past it and the top-level catch rendered it as a 500
    // `Unhandled error` -- a client mistake reported as a server fault, and
    // paged as one. A JSON `null` was the same 500 by a different route:
    // `body.barcode` on null is a TypeError.
    mockedAuthenticateClerkRequest.mockResolvedValue(authenticatedClerkOrgContext);
    const createProduct = vi.fn();
    const database = tierDatabase('free', { createProduct });

    for (const raw of ['{not json', 'null', '[]', '"a string"']) {
      const response = await resolveMinimalApiRoute(getMinimalRoutes(), {
        request: new Request('https://example.com/api/products', { method: 'POST', body: raw }),
        pathname: '/api/products',
        method: 'POST',
        db: database,
        env,
      });
      expect(response?.status, raw).toBe(400);
    }
    expect(createProduct).not.toHaveBeenCalled();
  });

  it('refuses an empty barcode or name on create, as it always has', async () => {
    // Pins the create-side half of the asymmetry the update guard closes: these
    // are refused here by `requiredString`, which is why '' had to be refused
    // in the shared validator too rather than only on the create path.
    mockedAuthenticateClerkRequest.mockResolvedValue(authenticatedClerkOrgContext);
    const createProduct = vi.fn();
    const database = tierDatabase('free', { createProduct });

    expect((await resolveCreate({ barcode: '', name: 'Milk' }, database))?.status).toBe(400);
    expect((await resolveCreate({ barcode: 'BAR-1', name: '' }, database))?.status).toBe(400);
    expect(createProduct).not.toHaveBeenCalled();
  });

  it('refuses a product create that would exceed the tier SKU cap', async () => {
    mockedAuthenticateClerkRequest.mockResolvedValue(authenticatedClerkOrgContext);
    // null is the database layer's "the cap subquery admitted no row" signal.
    const createProduct = vi.fn().mockResolvedValue(null);
    const database = tierDatabase('free', { createProduct });

    const response = await resolveMinimalApiRoute(getMinimalRoutes(), {
      request: new Request('https://example.com/api/products', {
        method: 'POST',
        body: JSON.stringify({ barcode: 'BAR-1', name: 'Milk' }),
      }),
      pathname: '/api/products',
      method: 'POST',
      db: database,
      env: enforcingEnv,
    });

    expect(response?.status).toBe(402);
    await expect(response?.json()).resolves.toMatchObject({
      error: expect.stringContaining('SKU limit reached'),
      code: 'SKU_LIMIT',
      limit: 500,
      retryable: false,
    });
  });

  it('passes the tier SKU cap to the database layer rather than a hardcoded one', async () => {
    mockedAuthenticateClerkRequest.mockResolvedValue(authenticatedClerkOrgContext);
    const createProduct = vi.fn().mockResolvedValue({ id: 1, name: 'Milk' });
    const database = tierDatabase('professional', { createProduct });

    const response = await resolveMinimalApiRoute(getMinimalRoutes(), {
      request: new Request('https://example.com/api/products', {
        method: 'POST',
        body: JSON.stringify({ barcode: 'BAR-1', name: 'Milk' }),
      }),
      pathname: '/api/products',
      method: 'POST',
      db: database,
      env,
    });

    expect(response?.status).toBe(201);
    // A cap resolved from the org's own tier, not the free-tier default: the
    // create would be wrongly refused at 500 SKUs if this regressed.
    expect(createProduct).toHaveBeenCalledWith('org_123', expect.anything(), 50000);
  });

  it('refuses an inventory create that would exceed the tier active-expiry cap', async () => {
    mockedAuthenticateClerkRequest.mockResolvedValue(authenticatedClerkOrgContext);
    const createInventoryItem = vi.fn().mockResolvedValue(null);
    const database = tierDatabase('free', { createInventoryItem });

    const response = await resolveMinimalApiRoute(getMinimalRoutes(), {
      request: new Request('https://example.com/api/inventory-items', {
        method: 'POST',
        body: JSON.stringify({
          productId: 1,
          expiryDate: new Date(Date.now() + 365 * 86_400_000).toISOString().slice(0, 10),
          locationId: 1,
        }),
      }),
      pathname: '/api/inventory-items',
      method: 'POST',
      db: database,
      env: enforcingEnv,
    });

    expect(response?.status).toBe(402);
    await expect(response?.json()).resolves.toMatchObject({
      error: expect.stringContaining('active expiry item limit reached'),
      limit: 500,
    });
  });

  // Task 3.1.a, measure-only mode. The default is OFF because the numbers in
  // LAUNCH_TIER_LIMITS are estimates pending a usage trial, and a cap that
  // refuses writes during the trial would truncate the data the trial exists to
  // gather. These assert the two halves of that: the write still succeeds, and
  // the crossing is still recorded.
  it('allows an over-cap product create when enforcement is off, and records it', async () => {
    mockedAuthenticateClerkRequest.mockResolvedValue(authenticatedClerkOrgContext);
    // Refuses under the real cap, admits under the lifted one -- the same shape
    // the SQL has, where the cap is a parameter of the INSERT.
    const createProduct = vi
      .fn()
      .mockImplementation((_org: string, _data: unknown, cap: number) =>
        Promise.resolve(cap === UNLIMITED_CAP ? { id: 1, name: 'Milk' } : null),
      );
    const database = tierDatabase('free', { createProduct });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    const response = await resolveMinimalApiRoute(getMinimalRoutes(), {
      request: new Request('https://example.com/api/products', {
        method: 'POST',
        body: JSON.stringify({ barcode: 'BAR-1', name: 'Milk' }),
      }),
      pathname: '/api/products',
      method: 'POST',
      db: database,
      env,
    });

    expect(response?.status).toBe(201);
    // The real cap is attempted first, so the refusal is observed rather than
    // skipped: a change that jumped straight to UNLIMITED_CAP would measure
    // nothing and this would catch it.
    expect(createProduct).toHaveBeenNthCalledWith(1, 'org_123', expect.anything(), 500);
    expect(createProduct).toHaveBeenNthCalledWith(2, 'org_123', expect.anything(), UNLIMITED_CAP);
    expect(findWarnEvent(warn, 'usage_limit_reached')).toEqual({
      event: 'usage_limit_reached',
      resource: 'SKU',
      organizationId: 'org_123',
      tier: 'free',
      limit: 500,
      enforced: false,
    });
    warn.mockRestore();
  });

  it('allows an over-cap inventory create when enforcement is off, and records it', async () => {
    mockedAuthenticateClerkRequest.mockResolvedValue(authenticatedClerkOrgContext);
    const createInventoryItem = vi
      .fn()
      .mockImplementation((_org: string, _user: string, _data: unknown, cap: number) =>
        Promise.resolve(cap === UNLIMITED_CAP ? { id: 1 } : null),
      );
    const database = tierDatabase('free', { createInventoryItem });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    const response = await resolveMinimalApiRoute(getMinimalRoutes(), {
      request: new Request('https://example.com/api/inventory-items', {
        method: 'POST',
        body: JSON.stringify({
          productId: 1,
          expiryDate: new Date(Date.now() + 365 * 86_400_000).toISOString().slice(0, 10),
          locationId: 1,
        }),
      }),
      pathname: '/api/inventory-items',
      method: 'POST',
      db: database,
      env,
    });

    expect(response?.status).toBe(201);
    expect(createInventoryItem).toHaveBeenCalledTimes(2);
    expect(findWarnEvent(warn, 'usage_limit_reached')).toMatchObject({
      event: 'usage_limit_reached',
      resource: 'active expiry item',
      enforced: false,
    });
    warn.mockRestore();
  });

  // Task 3.10: Express answered a duplicate product/expiry/location with 409.
  // Both shapes must map to it: the typed refusal from the read in
  // `createInventoryItem`, and the raw unique violation from the index that
  // closes the race the read leaves open.
  it.each([
    ['the duplicate refusal', () => new DuplicateInventoryItemError()],
    ['a unique violation from the index', () => Object.assign(new Error('dup'), { code: '23505' })],
  ])('answers a duplicate inventory create with 409 on %s', async (_name, makeError) => {
    mockedAuthenticateClerkRequest.mockResolvedValue(authenticatedClerkOrgContext);
    const createInventoryItem = vi.fn().mockRejectedValue(makeError());
    const database = tierDatabase('free', { createInventoryItem });

    const response = await resolveMinimalApiRoute(getMinimalRoutes(), {
      request: new Request('https://example.com/api/inventory-items', {
        method: 'POST',
        body: JSON.stringify({
          productId: 1,
          expiryDate: new Date(Date.now() + 365 * 86_400_000).toISOString().slice(0, 10),
          locationId: 1,
        }),
      }),
      pathname: '/api/inventory-items',
      method: 'POST',
      db: database,
      env,
    });

    expect(response?.status).toBe(409);
    await expect(response?.json()).resolves.toMatchObject({
      error: expect.stringContaining('same product, expiry date, and location'),
    });
  });

  it('answers an inventory update that collides with another active item with 409', async () => {
    mockedAuthenticateClerkRequest.mockResolvedValue(authenticatedClerkOrgContext);
    const updateInventoryItem = vi
      .fn()
      .mockRejectedValue(Object.assign(new Error('dup'), { code: '23505' }));
    const database = tierDatabase('free', { updateInventoryItem });

    const response = await resolveMinimalApiRoute(getMinimalRoutes(), {
      request: new Request('https://example.com/api/inventory-items/7', {
        method: 'PUT',
        body: JSON.stringify({ locationId: 2 }),
      }),
      pathname: '/api/inventory-items/7',
      method: 'PUT',
      db: database,
      env,
    });

    expect(response?.status).toBe(409);
  });

  it('still records the crossing when enforcement IS on', async () => {
    mockedAuthenticateClerkRequest.mockResolvedValue(authenticatedClerkOrgContext);
    const database = tierDatabase('free', { createProduct: vi.fn().mockResolvedValue(null) });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    await resolveMinimalApiRoute(getMinimalRoutes(), {
      request: new Request('https://example.com/api/products', {
        method: 'POST',
        body: JSON.stringify({ barcode: 'BAR-1', name: 'Milk' }),
      }),
      pathname: '/api/products',
      method: 'POST',
      db: database,
      env: enforcingEnv,
    });

    // The log is not a substitute for the refusal, it accompanies it -- so the
    // enforced flag is the only difference between the two states.
    expect(findWarnEvent(warn, 'usage_limit_reached')).toMatchObject({
      event: 'usage_limit_reached',
      enforced: true,
    });
    warn.mockRestore();
  });

  it.each(['1', 'yes', 'TRUE', ''])(
    'leaves enforcement off for the near-miss flag value %o',
    async (value) => {
      mockedAuthenticateClerkRequest.mockResolvedValue(authenticatedClerkOrgContext);
      const createProduct = vi
        .fn()
        .mockImplementation((_org: string, _data: unknown, cap: number) =>
          Promise.resolve(cap === UNLIMITED_CAP ? { id: 1, name: 'Milk' } : null),
        );
      const database = tierDatabase('free', { createProduct });
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

      const response = await resolveMinimalApiRoute(getMinimalRoutes(), {
        request: new Request('https://example.com/api/products', {
          method: 'POST',
          body: JSON.stringify({ barcode: 'BAR-1', name: 'Milk' }),
        }),
        pathname: '/api/products',
        method: 'POST',
        db: database,
        env: { USAGE_LIMITS_ENFORCE: value } as Env,
      });

      // A guard on customer writes should only arm on the exact opt-in string;
      // anything else must leave it disarmed rather than half-enabled.
      expect(response?.status).toBe(201);
      warn.mockRestore();
    },
  );

  it('forbids clearing a supplier policy for a non-admin before writing', async () => {
    mockedAuthenticateClerkRequest.mockResolvedValue(authenticatedClerkOrgContext);
    const clearSupplierPolicy = vi.fn();
    const database = {
      sql: vi.fn().mockResolvedValue([{ id: 7, organizationId: 'org_123', role: 'manager' }]),
      clearSupplierPolicy,
    } as unknown as Database;

    const response = await resolveMinimalApiRoute(getMinimalRoutes(), {
      request: new Request('https://example.com/api/supplier-credits/suppliers/4/policy', {
        method: 'DELETE',
      }),
      pathname: '/api/supplier-credits/suppliers/4/policy',
      method: 'DELETE',
      db: database,
      env,
    });

    expect(response?.status).toBe(403);
    await expect(response?.json()).resolves.toMatchObject({ code: 'AUTHORIZATION_ERROR' });
    expect(clearSupplierPolicy).not.toHaveBeenCalled();
  });

  it('forbids a bulk policy attach for a non-admin before writing', async () => {
    mockedAuthenticateClerkRequest.mockResolvedValue(authenticatedClerkOrgContext);
    const bulkAttachSupplier = vi.fn();
    const database = {
      sql: vi.fn().mockResolvedValue([{ id: 7, organizationId: 'org_123', role: 'team_member' }]),
      bulkAttachSupplier,
    } as unknown as Database;

    const response = await resolveMinimalApiRoute(getMinimalRoutes(), {
      request: new Request('https://example.com/api/supplier-credits/policy-review/bulk-attach', {
        method: 'POST',
        body: JSON.stringify({ supplierId: 4, brandIds: [10] }),
      }),
      pathname: '/api/supplier-credits/policy-review/bulk-attach',
      method: 'POST',
      db: database,
      env,
    });

    expect(response?.status).toBe(403);
    await expect(response?.json()).resolves.toMatchObject({ code: 'AUTHORIZATION_ERROR' });
    expect(bulkAttachSupplier).not.toHaveBeenCalled();
  });

  it('admits a legacy Clerk admin role string through the bulk policy attach gate', async () => {
    mockedAuthenticateClerkRequest.mockResolvedValue(authenticatedClerkOrgContext);
    const bulkAttachSupplier = vi.fn().mockResolvedValue({ attached: 1 });
    const database = {
      sql: vi.fn().mockResolvedValue([{ id: 7, organizationId: 'org_123', role: 'org:admin' }]),
      bulkAttachSupplier,
    } as unknown as Database;

    const response = await resolveMinimalApiRoute(getMinimalRoutes(), {
      request: new Request('https://example.com/api/supplier-credits/policy-review/bulk-attach', {
        method: 'POST',
        body: JSON.stringify({ supplierId: 4, brandIds: [10] }),
      }),
      pathname: '/api/supplier-credits/policy-review/bulk-attach',
      method: 'POST',
      db: database,
      env,
    });

    expect(response?.status).not.toBe(403);
    expect(bulkAttachSupplier).toHaveBeenCalled();
  });

  it('rejects claimability vocabulary on catalogue review', async () => {
    mockedAuthenticateClerkRequest.mockResolvedValue(authenticatedClerkOrgContext);
    const reviewBrands = vi.fn().mockResolvedValue({ items: [], nextCursor: null });
    const database = {
      sql: vi.fn().mockResolvedValue([{ id: 7, organizationId: 'org_123', role: 'admin' }]),
      reviewBrands,
    } as unknown as Database;

    const response = await resolveMinimalGet(
      '/api/supplier-credits/brand-review',
      database,
      '/api/supplier-credits/brand-review?state=CLAIMABLE',
    );

    expect(response?.status).toBe(400);
    expect(reviewBrands).not.toHaveBeenCalled();
  });

  it('passes the CONFIRMED catalogue-review state to the database', async () => {
    mockedAuthenticateClerkRequest.mockResolvedValue(authenticatedClerkOrgContext);
    const reviewBrands = vi.fn().mockResolvedValue({ items: [], nextCursor: null });
    const database = {
      sql: vi.fn().mockResolvedValue([{ id: 7, organizationId: 'org_123', role: 'admin' }]),
      reviewBrands,
    } as unknown as Database;

    const response = await resolveMinimalGet(
      '/api/supplier-credits/brand-review',
      database,
      '/api/supplier-credits/brand-review?state=CONFIRMED',
    );

    expect(response?.status).toBe(200);
    expect(reviewBrands).toHaveBeenCalledWith('org_123', {
      state: 'CONFIRMED',
      group: undefined,
      cursor: undefined,
      limit: 50,
    });
  });

  it('passes numbered catalogue pagination and title controls to the database', async () => {
    mockedAuthenticateClerkRequest.mockResolvedValue(authenticatedClerkOrgContext);
    const reviewBrands = vi.fn().mockResolvedValue({
      items: [],
      page: 2,
      pageSize: 25,
      totalItems: 0,
      totalPages: 0,
      nextCursor: null,
    });
    const database = {
      sql: vi.fn().mockResolvedValue([{ id: 7, organizationId: 'org_123', role: 'admin' }]),
      reviewBrands,
    } as unknown as Database;

    const response = await resolveMinimalGet(
      '/api/supplier-credits/brand-review',
      database,
      '/api/supplier-credits/brand-review?page=2&pageSize=25&title=Vitamin&titleMatch=startsWith&sort=titleDesc',
    );

    expect(response?.status).toBe(200);
    expect(reviewBrands).toHaveBeenCalledWith('org_123', {
      state: undefined,
      group: undefined,
      page: 2,
      pageSize: 25,
      title: 'Vitamin',
      titleMatch: 'startsWith',
      sort: 'titleDesc',
    });
  });

  it.each(['page=0', 'pageSize=101', 'page=1&cursor=5', 'titleMatch=equals', 'sort=newest'])(
    'rejects invalid numbered catalogue query %s',
    async (query) => {
      mockedAuthenticateClerkRequest.mockResolvedValue(authenticatedClerkOrgContext);
      const reviewBrands = vi.fn();
      const database = {
        sql: vi.fn().mockResolvedValue([{ id: 7, organizationId: 'org_123', role: 'admin' }]),
        reviewBrands,
      } as unknown as Database;

      const response = await resolveMinimalGet(
        '/api/supplier-credits/brand-review',
        database,
        `/api/supplier-credits/brand-review?${query}`,
      );

      expect(response?.status).toBe(400);
      expect(reviewBrands).not.toHaveBeenCalled();
    },
  );

  it('conflicts when a platform correction already has a terminal decision', async () => {
    mockedAuthenticateClerkRequest.mockResolvedValue(authenticatedClerkOrgContext);
    const database = {
      sql: vi.fn().mockResolvedValue([{ id: 7, organizationId: 'org_123', role: 'admin' }]),
      reviewCatalogueCorrection: vi.fn().mockResolvedValue('ALREADY_REVIEWED'),
    } as unknown as Database;
    const adminEnv = { PLATFORM_ADMIN_USER_IDS: '7' } as Env;

    const response = await resolveMinimalApiRoute(getMinimalRoutes(), {
      request: new Request('https://example.com/api/platform/catalogue-corrections/12', {
        method: 'PATCH',
        body: JSON.stringify({ status: 'REJECTED' }),
      }),
      pathname: '/api/platform/catalogue-corrections/12',
      method: 'PATCH',
      db: database,
      env: adminEnv,
    });

    expect(response?.status).toBe(409);
  });

  /**
   * Replaces a case that asserted this endpoint's seed INSERT carried
   * `created_at` / `updated_at` / `NOW()`. Task 3.1.j(a) deleted the seed: the
   * row it wrote was literal zeros with `max_users` 1 and `max_skus` 500 for
   * every organization regardless of tier, and after 3.1.a moved this response
   * onto live counts its only remaining reader was the seat gate — which now
   * counts live and resolves its cap from the tier too.
   *
   * Asserting the absence rather than deleting the case outright: reinstating
   * the seed would reinstate a row whose one possible effect is to mis-cap a
   * ten-seat professional trial at one seat.
   */
  it('writes nothing to organization_usage', async () => {
    mockedAuthenticateClerkRequest.mockResolvedValue(authenticatedClerkOrgContext);
    const dbWithRows = createAuthenticatedOrgDatabase(
      { 'FROM organization_usage': [] },
      {
        getUsageCounts: vi.fn().mockResolvedValue({ skus: 0, users: 0, activeExpiries: 0 }),
        getStorageUsedBytes: vi.fn().mockResolvedValue(0),
      },
    );

    const response = await resolveMinimalGet('/api/organization/usage', dbWithRows);

    expect(response?.status).toBe(200);
    const sqlCalls = vi.mocked(dbWithRows.sql).mock.calls.map(([strings]) => strings.join(' '));
    expect(sqlCalls.some((query) => query.includes('organization_usage'))).toBe(false);
  });
  it.each(['/api/subscription/current', '/api/organization/usage'])(
    'dispatches %s to auth instead of returning route-not-found',
    async (pathname) => {
      mockedAuthenticateClerkRequest.mockResolvedValue(
        new Response('Unauthorized', { status: 401 }),
      );
      const response = await resolveMinimalApiRoute(getMinimalRoutes(), {
        request: new Request(`https://example.com${pathname}`),
        pathname,
        method: 'GET',
        db,
        env,
      });

      expect(response).not.toBeNull();
      expect(response?.status).toBe(401);
    },
  );

  it.each([
    '/api/supplier-credits/suppliers',
    '/api/supplier-credits/claimable-pool',
    '/api/supplier-credits/recovery-report',
    '/api/supplier-credits/claims',
  ])('dispatches %s to auth instead of returning route-not-found', async (pathname) => {
    mockedAuthenticateClerkRequest.mockResolvedValue(new Response('Unauthorized', { status: 401 }));
    const response = await resolveMinimalApiRoute(getMinimalRoutes(), {
      request: new Request(`https://example.com${pathname}`),
      pathname,
      method: 'GET',
      db,
      env,
    });

    expect(response).not.toBeNull();
    expect(response?.status).toBe(401);
  });

  // --- Task 3.1.r: the last four Express-only routes, and the role gate -------

  /** A database whose auth lookup returns `role`, plus the method overrides. */
  function databaseWithRole(
    role: string,
    methodOverrides: Partial<Record<string, unknown>> = {},
  ): Database {
    return {
      ...methodOverrides,
      sql: vi.fn().mockResolvedValue([{ id: 7, organizationId: 'org_123', role }]),
    } as unknown as Database;
  }

  it('registers the routes rehomed by 3.1.r', () => {
    expect(getMinimalRoutes()).toEqual(
      expect.arrayContaining([
        expect.arrayContaining(['POST', '/api/organization/seed-demo-data']),
        expect.arrayContaining(['GET', '/api/reports/usage']),
      ]),
    );
    // The store-area read is registered by regex, so it is asserted by
    // dispatching rather than by scanning the table for a literal.
    expect(
      getMinimalRoutes().some(
        ([method, pattern]) =>
          method === 'GET' && pattern instanceof RegExp && pattern.test('/api/store-areas/12'),
      ),
    ).toBe(true);
  });

  describe('GET /api/store-areas/:id', () => {
    it('returns the area for its own organization', async () => {
      mockedAuthenticateClerkRequest.mockResolvedValue(authenticatedClerkOrgContext);
      const findStoreAreaById = vi.fn().mockResolvedValue({ id: 12, name: 'Chiller' });

      const response = await resolveMinimalGet(
        '/api/store-areas/12',
        databaseWithRole('team_member', { findStoreAreaById }),
      );

      expect(response?.status).toBe(200);
      await expect(response?.json()).resolves.toMatchObject({ id: 12, name: 'Chiller' });
      // The organization comes from the session, never from the request.
      expect(findStoreAreaById).toHaveBeenCalledWith('org_123', 12);
    });

    it('404s when the area is absent, matching the cross-tenant case', async () => {
      mockedAuthenticateClerkRequest.mockResolvedValue(authenticatedClerkOrgContext);

      const response = await resolveMinimalGet(
        '/api/store-areas/12',
        databaseWithRole('admin', { findStoreAreaById: vi.fn().mockResolvedValue(null) }),
      );

      expect(response?.status).toBe(404);
    });

    it('is readable by a team member, as in Express', async () => {
      // Express gated this route on authentication alone
      // (`backend/src/routes/store-area.routes.ts:77`). Asserted so a later
      // sweep that adds `requireOrgRole` to every store-area route has to
      // change a test that says why this one is different.
      mockedAuthenticateClerkRequest.mockResolvedValue(authenticatedClerkOrgContext);
      const findStoreAreaById = vi.fn().mockResolvedValue({ id: 3 });

      const response = await resolveMinimalGet(
        '/api/store-areas/3',
        databaseWithRole('team_member', { findStoreAreaById }),
      );

      expect(response?.status).not.toBe(403);
      expect(findStoreAreaById).toHaveBeenCalled();
    });
  });

  describe('the two rehomed report routes', () => {
    it('returns the usage report', async () => {
      mockedAuthenticateClerkRequest.mockResolvedValue(authenticatedClerkOrgContext);
      const getUsageReport = vi
        .fn()
        .mockResolvedValue([
          { role: 'admin', totalActivities: 2, creations: 1, updates: 1, deletions: 0 },
        ]);

      const response = await resolveMinimalGet(
        '/api/reports/usage',
        databaseWithRole('team_member', { getUsageReport }),
      );

      expect(response?.status).toBe(200);
      await expect(response?.json()).resolves.toMatchObject([{ role: 'admin' }]);
      expect(getUsageReport).toHaveBeenCalledWith('org_123');
    });

    it('does not serve GET /api/reports/analytics (removed, #539)', async () => {
      // Express gated this on `advanced_analytics`; the Worker port had no gate
      // and no caller, so the route was deleted rather than gated (#539). If it
      // returns, it needs a tier gate first -- this test names that decision.
      mockedAuthenticateClerkRequest.mockResolvedValue(authenticatedClerkOrgContext);

      const response = await resolveMinimalGet(
        '/api/reports/analytics',
        databaseWithRole('team_member'),
      );

      expect(response).toBeNull();
      expect(getMinimalRoutes().map(([, path]) => path)).not.toContain('/api/reports/analytics');
    });
  });

  describe('user management is admin-only (managers are refused)', () => {
    // Managers exist in production since #474: a second Clerk org:admin is
    // stored as `manager`. `applyUserRoleChange` never looks at the actor's
    // role, so these gates are the only thing between a manager and a takeover:
    // demote the sole admin, which frees the one admin slot, then promote
    // oneself into it.
    const dispatchUsers = (method: string, pathname: string, database: Database, body?: unknown) =>
      resolveMinimalApiRoute(getMinimalRoutes(), {
        request: new Request(`https://example.com${pathname}`, {
          method,
          ...(body === undefined
            ? {}
            : { body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } }),
        }),
        pathname,
        method,
        db: database,
        env,
      });

    const writes = () => ({
      listUsers: vi.fn().mockResolvedValue([]),
      updateUserRole: vi.fn(),
      softDeleteUser: vi.fn(),
      createUser: vi.fn(),
    });

    it.each([
      ['GET', '/api/users', undefined],
      ['POST', '/api/users', { role: 'team_member', username: 'x', pin: '1234' }],
      ['PUT', '/api/users/9', { role: 'team_member' }],
      ['DELETE', '/api/users/9', undefined],
    ])('refuses a manager and a team member on %s %s', async (method, pathname, body) => {
      for (const role of ['manager', 'team_member']) {
        mockedAuthenticateClerkRequest.mockResolvedValue(authenticatedClerkOrgContext);
        const methods = writes();

        const response = await dispatchUsers(
          method,
          pathname,
          databaseWithRole(role, methods),
          body,
        );

        expect(response?.status, `${role} ${method} ${pathname}`).toBe(403);
        for (const fn of Object.values(methods)) {
          expect(fn).not.toHaveBeenCalled();
        }
      }
    });

    it('still lets an admin list users, change a role and delete a user', async () => {
      mockedAuthenticateClerkRequest.mockResolvedValue(authenticatedClerkOrgContext);
      const methods = writes();
      methods.updateUserRole.mockResolvedValue({
        id: 9,
        email: 'a@b.test',
        username: null,
        role: 'manager',
        clerkUserId: 'user_9',
        createdAt: '2026-01-01 00:00:00',
        previousRole: 'team_member',
      });
      methods.softDeleteUser.mockResolvedValue(true);
      const database = databaseWithRole('admin', methods);

      const list = await dispatchUsers('GET', '/api/users', database);
      const update = await dispatchUsers('PUT', '/api/users/9', database, { role: 'manager' });
      const remove = await dispatchUsers('DELETE', '/api/users/9', database);

      expect(list?.status).toBe(200);
      expect(update?.status).toBe(200);
      expect(remove?.status).toBe(200);
      expect(methods.updateUserRole).toHaveBeenCalledTimes(1);
      expect(methods.softDeleteUser).toHaveBeenCalledTimes(1);
    });
  });

  describe('PUT /api/users/:id: how a failed role change is answered', () => {
    const put = (
      database: Database,
      body: unknown = { role: 'admin' },
      pathname = '/api/users/9',
    ) =>
      resolveMinimalApiRoute(getMinimalRoutes(), {
        request: new Request(`https://example.com${pathname}`, {
          method: 'PUT',
          body: JSON.stringify(body),
          headers: { 'Content-Type': 'application/json' },
        }),
        pathname,
        method: 'PUT',
        db: database,
        env,
      });

    // pg unique_violation SQLSTATE.
    const uniqueViolation = (fields: Record<string, unknown>) =>
      Object.assign(new Error('duplicate key value violates unique constraint'), {
        code: '23505',
        ...fields,
      });

    it.each([
      ['the driver reports the constraint', { constraint: 'users_one_active_admin_per_org' }],
      [
        'only the message names the index',
        {
          message:
            'duplicate key value violates unique constraint "users_one_active_admin_per_org"',
        },
      ],
    ])('answers 409 with the admin-slot message when %s', async (_label, fields) => {
      mockedAuthenticateClerkRequest.mockResolvedValue(authenticatedClerkOrgContext);
      const updateUserRole = vi.fn().mockRejectedValue(uniqueViolation(fields));

      const response = await put(databaseWithRole('admin', { updateUserRole }));

      expect(response?.status).toBe(409);
      await expect(response?.json()).resolves.toMatchObject({
        error:
          'This organization already has an admin. Change the current admin to another role first.',
      });
    });

    it('does not turn another unique violation into the admin-slot 409', async () => {
      mockedAuthenticateClerkRequest.mockResolvedValue(authenticatedClerkOrgContext);
      const updateUserRole = vi
        .fn()
        .mockRejectedValue(uniqueViolation({ constraint: 'users_username_key' }));

      await expect(put(databaseWithRole('admin', { updateUserRole }))).rejects.toThrow(
        'duplicate key',
      );
    });

    it('answers 404 when the user is not in the organization', async () => {
      mockedAuthenticateClerkRequest.mockResolvedValue(authenticatedClerkOrgContext);
      const updateUserRole = vi.fn().mockResolvedValue(null);

      const response = await put(databaseWithRole('admin', { updateUserRole }));

      expect(response?.status).toBe(404);
    });

    it('does not publish previousRole in the response', async () => {
      mockedAuthenticateClerkRequest.mockResolvedValue(authenticatedClerkOrgContext);
      const updateUserRole = vi.fn().mockResolvedValue({
        id: 9,
        email: 'a@b.test',
        username: null,
        role: 'manager',
        clerkUserId: 'user_9',
        createdAt: '2026-01-01 00:00:00',
        previousRole: 'team_member',
      });

      const response = await put(databaseWithRole('admin', { updateUserRole }), {
        role: 'manager',
      });

      expect(response?.status).toBe(200);
      const body = (await response?.json()) as Record<string, unknown>;
      expect(body).toMatchObject({ id: 9, role: 'manager' });
      expect(body).not.toHaveProperty('previousRole');
    });

    it.each([
      ['a missing role', {}],
      ['a role that does not exist', { role: 'owner-of-everything' }],
    ])('answers 400 for %s and changes nothing', async (_label, body) => {
      mockedAuthenticateClerkRequest.mockResolvedValue(authenticatedClerkOrgContext);
      const updateUserRole = vi.fn();

      const response = await put(databaseWithRole('admin', { updateUserRole }), body);

      expect(response?.status).toBe(400);
      expect(updateUserRole).not.toHaveBeenCalled();
    });
  });

  describe('POST /api/organization/seed-demo-data', () => {
    const seedRequest = () =>
      new Request('https://example.com/api/organization/seed-demo-data', {
        method: 'POST',
        body: JSON.stringify({}),
      });

    const dispatchSeed = (database: Database) =>
      resolveMinimalApiRoute(getMinimalRoutes(), {
        request: seedRequest(),
        pathname: '/api/organization/seed-demo-data',
        method: 'POST',
        db: database,
        env,
      });

    it('seeds for an admin and returns the counts', async () => {
      mockedAuthenticateClerkRequest.mockResolvedValue(authenticatedClerkOrgContext);
      const seedDemoData = vi.fn().mockResolvedValue({
        success: true,
        productsCreated: 8,
        areasCreated: 3,
        inventoryItemsCreated: 8,
      });

      const response = await dispatchSeed(databaseWithRole('admin', { seedDemoData }));

      expect(response?.status).toBe(200);
      await expect(response?.json()).resolves.toMatchObject({ productsCreated: 8 });
      expect(seedDemoData).toHaveBeenCalledWith('org_123');
    });

    it('admits a manager', async () => {
      mockedAuthenticateClerkRequest.mockResolvedValue(authenticatedClerkOrgContext);
      const seedDemoData = vi.fn().mockResolvedValue({ success: true });

      const response = await dispatchSeed(databaseWithRole('manager', { seedDemoData }));

      expect(response?.status).not.toBe(403);
      expect(seedDemoData).toHaveBeenCalled();
    });

    it('refuses a team member before writing anything', async () => {
      mockedAuthenticateClerkRequest.mockResolvedValue(authenticatedClerkOrgContext);
      const seedDemoData = vi.fn();

      const response = await dispatchSeed(databaseWithRole('team_member', { seedDemoData }));

      expect(response?.status).toBe(403);
      // Before, not after: a gate that refuses the response but still writes is
      // the failure mode worth pinning.
      expect(seedDemoData).not.toHaveBeenCalled();
    });

    it('admits a legacy Clerk admin spelling through the gate', async () => {
      // `normalizeRole` inside `hasOrgRole` is the reason this passes; a raw
      // comparison would refuse an actual admin (#517).
      mockedAuthenticateClerkRequest.mockResolvedValue(authenticatedClerkOrgContext);
      const seedDemoData = vi.fn().mockResolvedValue({ success: true });

      const response = await dispatchSeed(databaseWithRole('org:admin', { seedDemoData }));

      expect(response?.status).not.toBe(403);
      expect(seedDemoData).toHaveBeenCalled();
    });
  });

  describe('the store-walk role gates', () => {
    const dispatchPost = (pathname: string, database: Database, body: unknown = {}) =>
      resolveMinimalApiRoute(getMinimalRoutes(), {
        request: new Request(`https://example.com${pathname}`, {
          method: 'POST',
          body: JSON.stringify(body),
        }),
        pathname,
        method: 'POST',
        db: database,
        env,
      });

    it('refuses a team member starting a walk, and does not write', async () => {
      mockedAuthenticateClerkRequest.mockResolvedValue(authenticatedClerkOrgContext);
      const createCheckCycle = vi.fn();

      const response = await dispatchPost(
        '/api/store-areas/check-cycles',
        databaseWithRole('team_member', { createCheckCycle }),
        { name: 'Monday walk' },
      );

      expect(response?.status).toBe(403);
      expect(createCheckCycle).not.toHaveBeenCalled();
    });

    it('refuses a team member completing a walk, and does not write', async () => {
      mockedAuthenticateClerkRequest.mockResolvedValue(authenticatedClerkOrgContext);
      const completeCheckCycle = vi.fn();

      const response = await dispatchPost(
        '/api/store-areas/check-cycles/31/complete',
        databaseWithRole('team_member', { completeCheckCycle }),
      );

      expect(response?.status).toBe(403);
      expect(completeCheckCycle).not.toHaveBeenCalled();
    });

    it.each(['admin', 'manager'])('admits %s to start a walk', async (role) => {
      mockedAuthenticateClerkRequest.mockResolvedValue(authenticatedClerkOrgContext);
      const createCheckCycle = vi.fn().mockResolvedValue({ id: 1, name: 'Monday walk' });

      const response = await dispatchPost(
        '/api/store-areas/check-cycles',
        databaseWithRole(role, { createCheckCycle }),
        { name: 'Monday walk' },
      );

      expect(response?.status).toBe(201);
      expect(createCheckCycle).toHaveBeenCalled();
    });

    it('still lets a team member record a bay check', async () => {
      // The deliberate divergence from Express, which gated all three writes
      // `admin, manager`. In production `manager` does not exist, so gating this
      // one would have made recording a bay check admin-only -- the floor task
      // the store walk is built around. Starting and completing a cycle stay
      // gated; this does not.
      mockedAuthenticateClerkRequest.mockResolvedValue(authenticatedClerkOrgContext);
      const recordBayCheck = vi.fn().mockResolvedValue({ id: 5 });

      const response = await dispatchPost(
        '/api/store-areas/bay-checks',
        databaseWithRole('team_member', { recordBayCheck }),
        { storeAreaId: 3, itemsAddedCount: 0 },
      );

      expect(response?.status).not.toBe(403);
      expect(recordBayCheck).toHaveBeenCalled();
    });
  });
});
