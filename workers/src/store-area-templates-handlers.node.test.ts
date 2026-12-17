/**
 * Store-area starter set routes (openspec change add-base-sku-list, task 6.1):
 * who may call them and what the request may carry. The SQL is covered in
 * `database.store-area-templates.pglite.node.test.ts`.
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

function database(
  methods: Partial<Record<keyof Database, unknown>> = {},
  options: { role?: string; tier?: string } = {},
): Database {
  const { role = 'admin', tier = 'free' } = options;
  return {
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

describe('GET /api/store-areas/department-templates', () => {
  it('lists the departments for the tier of the session organization', async () => {
    const listDepartmentTemplates = vi.fn().mockResolvedValue([{ name: 'Vitamins', count: 4 }]);

    const response = await send(
      'GET',
      '/api/store-areas/department-templates',
      database({ listDepartmentTemplates }, { tier: 'starter' }),
    );

    expect(response?.status).toBe(200);
    expect(await response?.json()).toEqual({ departments: [{ name: 'Vitamins', count: 4 }] });
    expect(listDepartmentTemplates).toHaveBeenCalledWith(2);
  });

  it('refuses a team member', async () => {
    const listDepartmentTemplates = vi.fn();

    const response = await send(
      'GET',
      '/api/store-areas/department-templates',
      database({ listDepartmentTemplates }, { role: 'user' }),
    );

    expect(response?.status).toBe(403);
    expect(listDepartmentTemplates).not.toHaveBeenCalled();
  });
});

describe('POST /api/store-areas/from-templates', () => {
  it('creates for the session organization and ignores a payload organization', async () => {
    const createDepartmentsFromTemplates = vi
      .fn()
      .mockResolvedValue({ created: ['Cold and flu'], skipped: ['Vitamins'] });

    const response = await send(
      'POST',
      '/api/store-areas/from-templates',
      database({ createDepartmentsFromTemplates }),
      { names: ['  Cold and flu ', 'Vitamins'], organizationId: 'org_evil' },
    );

    expect(response?.status).toBe(200);
    expect(await response?.json()).toEqual({ created: ['Cold and flu'], skipped: ['Vitamins'] });
    expect(createDepartmentsFromTemplates).toHaveBeenCalledWith('org_123', [
      'Cold and flu',
      'Vitamins',
    ]);
  });

  it('refuses a team member', async () => {
    const createDepartmentsFromTemplates = vi.fn();

    const response = await send(
      'POST',
      '/api/store-areas/from-templates',
      database({ createDepartmentsFromTemplates }, { role: 'user' }),
      { names: ['Vitamins'] },
    );

    expect(response?.status).toBe(403);
    expect(createDepartmentsFromTemplates).not.toHaveBeenCalled();
  });

  it.each([
    ['a missing names list', {}],
    ['an empty names list', { names: [] }],
    ['a blank name', { names: ['Vitamins', '   '] }],
    ['a non-string name', { names: [3] }],
    ['an over-long name', { names: ['x'.repeat(61)] }],
  ])('rejects %s with 400', async (_label, body) => {
    const createDepartmentsFromTemplates = vi.fn();

    const response = await send(
      'POST',
      '/api/store-areas/from-templates',
      database({ createDepartmentsFromTemplates }),
      body,
    );

    expect(response?.status).toBe(400);
    expect(createDepartmentsFromTemplates).not.toHaveBeenCalled();
  });
});
