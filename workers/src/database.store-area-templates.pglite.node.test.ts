/**
 * Real-SQL coverage for the store-area starter set (openspec change
 * add-base-sku-list, task 6.1): the tier-scoped department list and the
 * duplicate-skipping create.
 *
 * The create writes tenant data, so it carries a tenant-isolation case
 * (mutation-verified by removing the `organization_id` predicate of the
 * NOT EXISTS probe: the "other organization" test then fails).
 *
 * Runs under `vitest.node.config.mts` (`npm run test:db`).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { NeonQueryFunction } from '@neondatabase/serverless';
import {
  createStoreAreaTemplatesDatabase,
  type StoreAreaTemplatesDatabase,
} from './store-area-templates-database';
import {
  createPgliteHarness,
  createTaggedSql,
  seedOrganization,
  type PgliteHarness,
} from './__tests__/pglite-db';

const ORG = 'org-a';
const OTHER_ORG = 'org-b';

describe('store-area templates (real SQL)', () => {
  let harness: PgliteHarness;
  let sql: NeonQueryFunction<false, false>;
  let db: StoreAreaTemplatesDatabase;

  beforeAll(async () => {
    harness = await createPgliteHarness();
    sql = createTaggedSql(harness.pg);
    db = createStoreAreaTemplatesDatabase(sql);
  }, 60_000);

  afterAll(async () => {
    await harness.close();
  });

  beforeEach(async () => {
    await sql`DELETE FROM store_areas`;
    await sql`DELETE FROM master_catalogue_entries`;
    await sql`DELETE FROM organizations`;
    await seedOrganization(harness.pg, ORG, 'Org A');
    await seedOrganization(harness.pg, OTHER_ORG, 'Org B');
  });

  const seedEntry = async (
    barcode: string,
    category: string | null,
    tier: number | null,
    retired = false,
  ) => {
    await sql`
      INSERT INTO master_catalogue_entries
        (barcode, description, brand_name, category, base_tier, retired_at, updated_at)
      VALUES (${barcode}, ${`Item ${barcode}`}, 'Acme', ${category}, ${tier},
              ${retired ? new Date('2026-01-01T00:00:00Z').toISOString() : null}, NOW())`;
  };

  const seedArea = async (organizationId: string, name: string, parentId: number | null = null) => {
    const rows = await sql`
      INSERT INTO store_areas (organization_id, name, parent_id, updated_at)
      VALUES (${organizationId}, ${name}, ${parentId}, NOW()) RETURNING id`;
    return Number(rows[0].id);
  };

  const areas = async (organizationId = ORG) =>
    (await sql`
      SELECT name, parent_id AS "parentId" FROM store_areas
      WHERE organization_id = ${organizationId} ORDER BY id`) as Array<Record<string, unknown>>;

  describe('listDepartmentTemplates', () => {
    it('lists departments within the tier with counts, trimmed and sorted', async () => {
      await seedEntry('9300000000011', 'Cold and flu', 1);
      await seedEntry('9300000000028', ' Cold and flu ', 1);
      await seedEntry('9300000000035', 'Vitamins', 2);
      await seedEntry('9300000000042', 'Skin care', 3);

      expect(await db.listDepartmentTemplates(2)).toEqual([
        { name: 'Cold and flu', count: 2 },
        { name: 'Vitamins', count: 1 },
      ]);
      expect(await db.listDepartmentTemplates(1)).toEqual([{ name: 'Cold and flu', count: 2 }]);
    });

    it('leaves out retired, unlisted, uncategorised and blank-category entries', async () => {
      await seedEntry('9300000000011', 'Retired dept', 1, true);
      await seedEntry('9300000000028', 'Unlisted dept', null);
      await seedEntry('9300000000035', null, 1);
      await seedEntry('9300000000042', '  ', 1);
      await seedEntry('9300000000059', 'Kept', 1);

      expect(await db.listDepartmentTemplates(3)).toEqual([{ name: 'Kept', count: 1 }]);
    });
  });

  describe('createDepartmentsFromTemplates', () => {
    it('creates top-level departments with a NULL parent', async () => {
      const result = await db.createDepartmentsFromTemplates(ORG, ['Cold and flu', 'Vitamins']);

      expect(result).toEqual({ created: ['Cold and flu', 'Vitamins'], skipped: [] });
      expect(await areas()).toEqual([
        { name: 'Cold and flu', parentId: null },
        { name: 'Vitamins', parentId: null },
      ]);
    });

    it('skips an existing department ignoring case and surrounding whitespace', async () => {
      await seedArea(ORG, '  cold AND flu ');

      const result = await db.createDepartmentsFromTemplates(ORG, ['Cold and flu', 'Vitamins']);

      expect(result).toEqual({ created: ['Vitamins'], skipped: ['Cold and flu'] });
      expect(await areas()).toHaveLength(2);
    });

    it('does not treat a bay with the same name as a department', async () => {
      const parent = await seedArea(ORG, 'Pharmacy');
      await seedArea(ORG, 'Vitamins', parent);

      const result = await db.createDepartmentsFromTemplates(ORG, ['Vitamins']);

      expect(result).toEqual({ created: ['Vitamins'], skipped: [] });
    });

    it('skips a name the request repeats, keeping the first spelling', async () => {
      const result = await db.createDepartmentsFromTemplates(ORG, ['Vitamins', 'vitamins', 'Skin']);

      expect(result).toEqual({ created: ['Vitamins', 'Skin'], skipped: ['vitamins'] });
      expect((await areas()).map((a) => a.name)).toEqual(['Vitamins', 'Skin']);
    });

    it('is a no-op when confirmed a second time', async () => {
      await db.createDepartmentsFromTemplates(ORG, ['Cold and flu']);

      const again = await db.createDepartmentsFromTemplates(ORG, ['Cold and flu']);

      expect(again).toEqual({ created: [], skipped: ['Cold and flu'] });
      expect(await areas()).toHaveLength(1);
    });

    it("ignores another organization's departments and never writes to it", async () => {
      await seedArea(OTHER_ORG, 'Cold and flu');

      const result = await db.createDepartmentsFromTemplates(ORG, ['Cold and flu']);

      expect(result).toEqual({ created: ['Cold and flu'], skipped: [] });
      expect(await areas(ORG)).toHaveLength(1);
      expect(await areas(OTHER_ORG)).toHaveLength(1);
    });
  });
});
