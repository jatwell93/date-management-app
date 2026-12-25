/**
 * Real-SQL coverage for adopting the base list (openspec change add-base-sku-list,
 * task 3.1).
 *
 * The property under test is the statement: one set-based INSERT ... SELECT with
 * the tier cut-off, the margin maths, the exclusions and the limit inside it. A
 * stubbed `sql` would pass an implementation that got any of them wrong.
 *
 * Every query on tenant data carries a tenant-isolation case (seed a second
 * organization's rows, assert they never leak), and each was mutation-verified
 * by removing its `organization_id` predicate.
 *
 * Runs under `vitest.node.config.mts` (`*.node.test.ts`, `npm run test:db`).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { NeonQueryFunction } from '@neondatabase/serverless';
import { createBaseListDatabase, type BaseListDatabase } from './base-list-database';
import {
  createPgliteHarness,
  createTaggedSql,
  seedOrganization,
  type PgliteHarness,
} from './__tests__/pglite-db';

const ORG = 'org-a';
const OTHER_ORG = 'org-b';

interface EntrySeed {
  barcode: string;
  tier: number | null;
  rrp?: number | null;
  api?: string | null;
  sigma?: string | null;
  ch2?: string | null;
  brand?: string;
  alt?: string[];
  retired?: boolean;
  description?: string;
}

describe('base list adoption (real SQL)', () => {
  let harness: PgliteHarness;
  let sql: NeonQueryFunction<false, false>;
  let db: BaseListDatabase;

  beforeAll(async () => {
    harness = await createPgliteHarness();
    sql = createTaggedSql(harness.pg);
    db = createBaseListDatabase(sql);
  }, 60_000);

  afterAll(async () => {
    await harness.close();
  });

  beforeEach(async () => {
    await sql`DELETE FROM products`;
    await sql`DELETE FROM brands`;
    await sql`DELETE FROM master_catalogue_entries`;
    await sql`DELETE FROM organizations`;
    await seedOrganization(harness.pg, ORG, 'Org A');
    await seedOrganization(harness.pg, OTHER_ORG, 'Org B');
  });

  const seedEntry = async (entry: EntrySeed) => {
    const alt = `{${(entry.alt ?? []).join(',')}}`;
    const rows = await sql`
      INSERT INTO master_catalogue_entries
        (barcode, description, api_sku, sigma_sku, ch2_sku, brand_name, rrp, base_tier,
         alt_barcodes, retired_at, updated_at)
      VALUES (${entry.barcode}, ${entry.description ?? `Item ${entry.barcode}`},
              ${entry.api ?? null}, ${entry.sigma ?? null}, ${entry.ch2 ?? null},
              ${entry.brand ?? 'Acme'}, ${entry.rrp === undefined ? 10 : entry.rrp},
              ${entry.tier}, ${alt}::text[],
              ${entry.retired ? new Date('2026-01-01T00:00:00Z').toISOString() : null}, NOW())
      RETURNING id`;
    return Number(rows[0].id);
  };

  const seedOwnProduct = async (organizationId: string, barcode: string, sku: string) => {
    await sql`
      INSERT INTO products (organization_id, barcode, sku, name, cost_price, updated_at)
      VALUES (${organizationId}, ${barcode}, ${sku}, ${`Own ${barcode}`}, 1, NOW())`;
  };

  const products = async (organizationId = ORG) =>
    (await sql`
      SELECT barcode, sku, name, cost_price AS "cost", retail_price AS "retail",
             base_list_cost_price AS "importedCost", base_list_retail_price AS "importedRetail",
             catalogue_entry_id AS "entryId", brand_id AS "brandId"
      FROM products WHERE organization_id = ${organizationId} ORDER BY id`) as Array<
      Record<string, unknown>
    >;

  const adopt = (overrides: Partial<Parameters<BaseListDatabase['adoptBaseList']>[1]> = {}) =>
    db.adoptBaseList(ORG, {
      supplier: 'SIGMA',
      marginPct: 35,
      tierLevel: 1,
      room: 500,
      ...overrides,
    });

  it('imports only the tier allowance, with the supplier code as SKU and cost at 65% of RRP', async () => {
    await seedEntry({ barcode: '9300000000011', tier: 1, rrp: 10, sigma: 'S1' });
    await seedEntry({ barcode: '9300000000028', tier: 2, rrp: 10, sigma: 'S2' });
    await seedEntry({ barcode: '9300000000035', tier: 3, rrp: 10, sigma: 'S3' });

    const outcome = await adopt({ tierLevel: 1 });

    expect(outcome).toEqual({
      kind: 'SUCCESS',
      imported: 1,
      skippedNoSupplierSku: 0,
      skippedLimit: 0,
    });
    const rows = await products();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      barcode: '9300000000011',
      sku: 'S1',
      cost: 6.5,
      retail: 10,
      importedCost: 6.5,
      importedRetail: 10,
    });
  });

  it('lets Starter see Free and Starter rows, and Professional see all', async () => {
    await seedEntry({ barcode: '9300000000011', tier: 1, sigma: 'S1' });
    await seedEntry({ barcode: '9300000000028', tier: 2, sigma: 'S2' });
    await seedEntry({ barcode: '9300000000035', tier: 3, sigma: 'S3' });

    await adopt({ tierLevel: 2 });
    expect((await products()).map((p) => p.sku)).toEqual(['S1', 'S2']);

    await adopt({ tierLevel: 3 });
    expect((await products()).map((p) => p.sku)).toEqual(['S1', 'S2', 'S3']);
  });

  it('records the supplier, margin and adoption time on the organization', async () => {
    await seedEntry({ barcode: '9300000000011', tier: 1, sigma: 'S1' });

    await adopt({ marginPct: 40 });

    const rows = await sql`
      SELECT base_list_supplier AS supplier, base_list_margin_pct AS margin,
             base_list_adopted_at AS "adoptedAt"
      FROM organizations WHERE id = ${ORG}`;
    expect(rows[0]).toMatchObject({ supplier: 'SIGMA', margin: 40 });
    expect(rows[0].adoptedAt).not.toBeNull();
  });

  it.each([
    [20, 40, 12],
    [10, 35, 6.5],
    [12, 30, 8.4],
    [9.99, 0, 9.99],
    [10, 90, 1],
    [0.1, 35, 0.07],
  ])('estimates cost for RRP %s at %s%% margin as %s', async (rrp, margin, expected) => {
    await seedEntry({ barcode: '9300000000011', tier: 1, rrp, sigma: 'S1' });

    await adopt({ marginPct: margin });

    const [row] = await products();
    expect(row.cost).toBe(expected);
    expect(row.importedCost).toBe(expected);
    expect(row.retail).toBe(rrp);
  });

  it('skips entries without the chosen supplier code and counts them', async () => {
    await seedEntry({ barcode: '9300000000011', tier: 1, sigma: 'S1', ch2: null });
    await seedEntry({ barcode: '9300000000028', tier: 1, sigma: 'S2', ch2: 'C2' });
    await seedEntry({ barcode: '9300000000035', tier: 1, sigma: 'S3', ch2: '' });

    const outcome = await adopt({ supplier: 'CH2' });

    expect(outcome).toMatchObject({ kind: 'SUCCESS', imported: 1, skippedNoSupplierSku: 2 });
    expect((await products()).map((p) => p.sku)).toEqual(['C2']);
  });

  it('leaves out retired, unlisted and unpriced entries', async () => {
    await seedEntry({ barcode: '9300000000011', tier: 1, sigma: 'S1', retired: true });
    await seedEntry({ barcode: '9300000000028', tier: null, sigma: 'S2' });
    await seedEntry({ barcode: '9300000000035', tier: 1, sigma: 'S3', rrp: null });
    await seedEntry({ barcode: '9300000000042', tier: 1, sigma: 'S4' });

    await adopt();

    expect((await products()).map((p) => p.sku)).toEqual(['S4']);
  });

  it('stops at the room left under the SKU limit, lowest tier and id first', async () => {
    await sql`
      INSERT INTO products (organization_id, barcode, sku, name, cost_price, updated_at)
      SELECT ${ORG}, 'OWN-' || g, 'OWN-SKU-' || g, 'Own ' || g, 1, NOW()
      FROM generate_series(1, 480) g`;
    await seedEntry({ barcode: '9300000000028', tier: 2, sigma: 'T2' });
    for (let i = 0; i < 25; i += 1) {
      await seedEntry({
        barcode: `93100000000${String(i).padStart(2, '0')}`,
        tier: 1,
        sigma: `F${i}`,
      });
    }

    const outcome = await adopt({ tierLevel: 2, room: 20 });

    expect(outcome).toMatchObject({ kind: 'SUCCESS', imported: 20, skippedLimit: 6 });
    const imported = (await products()).filter((p) => p.entryId !== null);
    expect(imported).toHaveLength(20);
    expect(imported.every((p) => String(p.sku).startsWith('F'))).toBe(true);
    expect(imported.some((p) => p.sku === 'T2')).toBe(false);
  });

  it('imports nothing when there is no room', async () => {
    await seedEntry({ barcode: '9300000000011', tier: 1, sigma: 'S1' });

    const outcome = await adopt({ room: 0 });

    expect(outcome).toMatchObject({ kind: 'SUCCESS', imported: 0, skippedLimit: 1 });
    expect(await products()).toHaveLength(0);
  });

  it("keeps the store's own product when its barcode is the entry's primary barcode", async () => {
    await seedEntry({ barcode: '9300000000011', tier: 1, sigma: 'S1' });
    await seedOwnProduct(ORG, '9300000000011', 'MINE-1');

    const outcome = await adopt();

    expect(outcome).toMatchObject({ imported: 0 });
    const rows = await products();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ sku: 'MINE-1', name: 'Own 9300000000011', entryId: null });
  });

  it("keeps the store's own product when its barcode is an alternate barcode of the entry", async () => {
    await seedEntry({
      barcode: '9300000000011',
      tier: 1,
      sigma: 'S1',
      alt: ['19300000000018', '9300000000099'],
    });
    await seedOwnProduct(ORG, '19300000000018', 'MINE-1');

    const outcome = await adopt();

    expect(outcome).toMatchObject({ imported: 0 });
    const rows = await products();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ sku: 'MINE-1', entryId: null });
  });

  it('skips an entry whose chosen SKU the store already holds under another barcode', async () => {
    await seedEntry({ barcode: '9300000000011', tier: 1, sigma: 'S1' });
    await seedEntry({ barcode: '9300000000028', tier: 1, sigma: 'S2' });
    await seedOwnProduct(ORG, 'OWN-BARCODE', 'S1');

    const outcome = await adopt();

    expect(outcome).toMatchObject({ imported: 1 });
    expect((await products()).map((p) => p.sku)).toEqual(['S1', 'S2']);
    expect((await products())[0]).toMatchObject({ barcode: 'OWN-BARCODE', entryId: null });
  });

  it('keeps the lower tier, lower id entry when two share a supplier code', async () => {
    await seedEntry({ barcode: '9300000000011', tier: 2, sigma: 'DUP' });
    await seedEntry({ barcode: '9300000000028', tier: 1, sigma: 'DUP' });

    await adopt({ tierLevel: 2 });

    const rows = await products();
    expect(rows).toHaveLength(1);
    expect(rows[0].barcode).toBe('9300000000028');
  });

  it('is idempotent: a re-run adds nothing and leaves products unchanged', async () => {
    await seedEntry({ barcode: '9300000000011', tier: 1, sigma: 'S1', brand: 'Acme' });
    await seedEntry({ barcode: '9300000000028', tier: 1, sigma: 'S2', brand: 'Acme' });

    await adopt();
    const before = await products();
    const brandsBefore = await sql`SELECT id FROM brands WHERE organization_id = ${ORG}`;
    const rerun = await adopt();

    expect(rerun).toMatchObject({ kind: 'SUCCESS', imported: 0 });
    expect(await products()).toEqual(before);
    expect(await sql`SELECT id FROM brands WHERE organization_id = ${ORG}`).toEqual(brandsBefore);
  });

  it('does not change an edited product on a re-run', async () => {
    await seedEntry({ barcode: '9300000000011', tier: 1, sigma: 'S1' });
    await adopt();
    await sql`UPDATE products SET cost_price = 3.21, name = 'Renamed' WHERE organization_id = ${ORG}`;

    await adopt();

    expect((await products())[0]).toMatchObject({ cost: 3.21, name: 'Renamed', importedCost: 6.5 });
  });

  it('refuses a different supplier than the one recorded, and writes nothing', async () => {
    await seedEntry({ barcode: '9300000000011', tier: 1, sigma: 'S1', ch2: 'C1' });
    await adopt({ supplier: 'SIGMA' });

    const outcome = await adopt({ supplier: 'CH2', marginPct: 50 });

    expect(outcome).toEqual({ kind: 'SUPPLIER_CONFLICT', recordedSupplier: 'SIGMA' });
    expect(await products()).toHaveLength(1);
    const [org] = await sql`
      SELECT base_list_supplier AS supplier, base_list_margin_pct AS margin
      FROM organizations WHERE id = ${ORG}`;
    expect(org).toMatchObject({ supplier: 'SIGMA', margin: 35 });
  });

  it('creates REFERENCE brands, links products, and creates no supplier', async () => {
    await seedEntry({ barcode: '9300000000011', tier: 1, sigma: 'S1', brand: 'Acme' });
    await seedEntry({ barcode: '9300000000028', tier: 1, sigma: 'S2', brand: 'Acme' });
    await seedEntry({ barcode: '9300000000035', tier: 1, sigma: 'S3', brand: 'Zed' });
    await sql`INSERT INTO brands (organization_id, name, source, updated_at)
              VALUES (${ORG}, 'Zed', 'USER_ADDED', NOW())`;

    await adopt();

    const brands = await sql`
      SELECT name, source FROM brands WHERE organization_id = ${ORG} ORDER BY name`;
    expect(brands).toEqual([
      { name: 'Acme', source: 'REFERENCE' },
      { name: 'Zed', source: 'USER_ADDED' },
    ]);
    const linked = await sql`
      SELECT p.sku, b.name AS brand FROM products p JOIN brands b ON b.id = p.brand_id
      WHERE p.organization_id = ${ORG} ORDER BY p.sku`;
    expect(linked).toEqual([
      { sku: 'S1', brand: 'Acme' },
      { sku: 'S2', brand: 'Acme' },
      { sku: 'S3', brand: 'Zed' },
    ]);
    const suppliers = await sql`SELECT id FROM suppliers WHERE organization_id = ${ORG}`;
    expect(suppliers).toHaveLength(0);
  });

  describe('top-up (a later adoption by the recorded supplier)', () => {
    it('adds the rows an upgrade unlocks and leaves the earlier products unchanged', async () => {
      await seedEntry({ barcode: '9300000000011', tier: 1, sigma: 'S1' });
      await seedEntry({ barcode: '9300000000028', tier: 2, sigma: 'S2' });
      await adopt({ tierLevel: 1 });
      await sql`UPDATE products SET cost_price = 3.21 WHERE organization_id = ${ORG}`;
      const before = await products();

      const outcome = await adopt({ tierLevel: 2 });

      expect(outcome).toMatchObject({ kind: 'SUCCESS', imported: 1 });
      const after = await products();
      expect(after.map((p) => p.sku)).toEqual(['S1', 'S2']);
      expect(after[0]).toEqual(before[0]);
    });

    it('works for a store that began with its own list, and records the supplier', async () => {
      await seedEntry({ barcode: '9300000000011', tier: 1, sigma: 'S1' });
      await seedEntry({ barcode: '9300000000028', tier: 1, sigma: 'S2' });
      await seedOwnProduct(ORG, '9300000000011', 'MINE-1');
      expect((await db.getBaseListState(ORG, 1)).supplier).toBeNull();

      const outcome = await adopt({ marginPct: 40 });

      expect(outcome).toMatchObject({ kind: 'SUCCESS', imported: 1 });
      expect((await products()).map((p) => p.sku)).toEqual(['MINE-1', 'S2']);
      expect(await db.getBaseListState(ORG, 1)).toMatchObject({
        supplier: 'SIGMA',
        marginPct: 40,
      });
    });
  });

  describe('price sync', () => {
    const setRrp = (barcode: string, rrp: number | null) =>
      sql`UPDATE master_catalogue_entries SET rrp = ${rrp} WHERE barcode = ${barcode}`;

    it('lets an untouched price follow the list and re-estimates its cost', async () => {
      await seedEntry({ barcode: '9300000000011', tier: 1, rrp: 10, sigma: 'S1' });
      await adopt();
      await setRrp('9300000000011', 12);

      expect((await db.getBaseListState(ORG, 1)).priceUpdatesAvailable).toBe(1);
      const outcome = await db.syncBaseList(ORG, null);

      expect(outcome).toEqual({ marginPct: 35, updated: 1, skippedEdited: 0, retired: 0 });
      expect((await products())[0]).toMatchObject({
        retail: 12,
        cost: 7.8,
        importedRetail: 12,
        importedCost: 7.8,
      });
      expect((await db.getBaseListState(ORG, 1)).priceUpdatesAvailable).toBe(0);
    });

    it('keeps an edited price and counts it as skipped', async () => {
      await seedEntry({ barcode: '9300000000011', tier: 1, rrp: 10, sigma: 'S1' });
      await seedEntry({ barcode: '9300000000028', tier: 1, rrp: 10, sigma: 'S2' });
      await adopt();
      await sql`UPDATE products SET cost_price = 3.21 WHERE sku = 'S1' AND organization_id = ${ORG}`;
      await setRrp('9300000000011', 12);
      await setRrp('9300000000028', 12);

      const outcome = await db.syncBaseList(ORG, null);

      expect(outcome).toMatchObject({ updated: 1, skippedEdited: 1 });
      const [edited, untouched] = await products();
      expect(edited).toMatchObject({ cost: 3.21, retail: 10, importedRetail: 10 });
      expect(untouched).toMatchObject({ cost: 7.8, retail: 12 });
    });

    it('treats an edited retail price as edited too', async () => {
      await seedEntry({ barcode: '9300000000011', tier: 1, rrp: 10, sigma: 'S1' });
      await adopt();
      await sql`UPDATE products SET retail_price = 11 WHERE organization_id = ${ORG}`;
      await setRrp('9300000000011', 12);

      expect(await db.syncBaseList(ORG, null)).toMatchObject({ updated: 0, skippedEdited: 1 });
      expect((await products())[0]).toMatchObject({ retail: 11, cost: 6.5 });
    });

    it('records a new margin and re-estimates untouched costs from it', async () => {
      await seedEntry({ barcode: '9300000000011', tier: 1, rrp: 10, sigma: 'S1' });
      await adopt();

      const outcome = await db.syncBaseList(ORG, 30);

      expect(outcome).toMatchObject({ marginPct: 30, updated: 1 });
      expect((await products())[0]).toMatchObject({ cost: 7, importedCost: 7, retail: 10 });
      expect((await db.getBaseListState(ORG, 1)).marginPct).toBe(30);
    });

    it('leaves a product alone when its entry is retired, and counts it', async () => {
      await seedEntry({ barcode: '9300000000011', tier: 1, rrp: 10, sigma: 'S1' });
      await adopt();
      await sql`UPDATE master_catalogue_entries SET retired_at = NOW(), rrp = 99`;

      const outcome = await db.syncBaseList(ORG, null);

      expect(outcome).toMatchObject({ updated: 0, skippedEdited: 0, retired: 1 });
      expect((await products())[0]).toMatchObject({ retail: 10, cost: 6.5 });
      expect((await db.getBaseListState(ORG, 1)).priceUpdatesAvailable).toBe(0);
    });

    it('changes nothing when prices and margin are unchanged', async () => {
      await seedEntry({ barcode: '9300000000011', tier: 1, rrp: 10, sigma: 'S1' });
      await adopt();
      const before = await products();

      expect(await db.syncBaseList(ORG, null)).toMatchObject({ updated: 0, skippedEdited: 0 });
      expect(await products()).toEqual(before);
    });

    it('never touches own products', async () => {
      await seedOwnProduct(ORG, 'OWN-1', 'OWN-SKU');

      expect(await db.syncBaseList(ORG, null)).toMatchObject({ updated: 0, skippedEdited: 0 });
    });
  });

  describe('lock reconcile', () => {
    const locked = async (organizationId = ORG) =>
      (
        (await sql`
          SELECT sku FROM products
          WHERE organization_id = ${organizationId} AND locked_over_plan ORDER BY sku`) as Array<
          Record<string, unknown>
        >
      ).map((r) => r.sku);

    /** Tier 1 (T1a, T1b), tier 2 (T2) and tier 3 (T3a, T3b), adopted by Professional. */
    const adoptAllTiers = async () => {
      await seedEntry({ barcode: '9300000000011', tier: 1, sigma: 'T1a' });
      await seedEntry({ barcode: '9300000000028', tier: 1, sigma: 'T1b' });
      await seedEntry({ barcode: '9300000000035', tier: 2, sigma: 'T2' });
      await seedEntry({ barcode: '9300000000042', tier: 3, sigma: 'T3a' });
      await seedEntry({ barcode: '9300000000059', tier: 3, sigma: 'T3b' });
      await adopt({ tierLevel: 3, room: 100 });
    };

    const removeBySku = async (sku: string) => {
      // `deleteProduct` itself is covered in database.product-excess-delete.
      await sql`
        UPDATE products SET removed_at = NOW(), locked_over_plan = false
        WHERE organization_id = ${ORG} AND sku = ${sku}`;
    };

    it('unfreezes the next product when a visible one is removed', async () => {
      await adoptAllTiers();
      await db.reconcileBaseListLocks(ORG, 3);

      await removeBySku('T1a');

      expect(await db.reconcileBaseListLocks(ORG, 3)).toEqual({ excess: 1, locked: 1 });
      expect(await locked()).toEqual(['T3b']);
    });

    it('does not add a removed product back on a top-up', async () => {
      await adoptAllTiers();
      await removeBySku('T1a');

      const outcome = await adopt({ tierLevel: 3, room: 100 });

      expect(outcome).toMatchObject({ kind: 'SUCCESS', imported: 0 });
      const live = await sql`
        SELECT sku FROM products WHERE organization_id = ${ORG} AND removed_at IS NULL`;
      expect(live.map((row) => row.sku)).not.toContain('T1a');
      expect(live).toHaveLength(4);
    });

    it('locks the excess, highest tier then highest id first, and deletes nothing', async () => {
      await adoptAllTiers();

      const outcome = await db.reconcileBaseListLocks(ORG, 3);

      expect(outcome).toEqual({ excess: 2, locked: 2 });
      expect(await locked()).toEqual(['T3a', 'T3b']);
      expect(await products()).toHaveLength(5);

      await db.reconcileBaseListLocks(ORG, 1);
      expect(await locked()).toEqual(['T2', 'T3a', 'T3b', 'T1b'].sort());
    });

    it('never locks own products, even when they are the newest', async () => {
      await adoptAllTiers();
      await seedOwnProduct(ORG, 'OWN-1', 'OWN-1');

      await db.reconcileBaseListLocks(ORG, 5);

      expect(await locked()).toEqual(['T3b']);
      expect(await locked()).not.toContain('OWN-1');
    });

    it('clears every lock once the store is under the limit again', async () => {
      await adoptAllTiers();
      await db.reconcileBaseListLocks(ORG, 2);
      expect(await locked()).toHaveLength(3);

      const outcome = await db.reconcileBaseListLocks(ORG, 500);

      expect(outcome).toEqual({ excess: 0, locked: 0 });
      expect(await locked()).toEqual([]);
    });

    it('locks only what it can when own products alone exceed the limit', async () => {
      await seedEntry({ barcode: '9300000000011', tier: 1, sigma: 'T1a' });
      await adopt();
      await seedOwnProduct(ORG, 'OWN-1', 'OWN-1');
      await seedOwnProduct(ORG, 'OWN-2', 'OWN-2');
      await seedOwnProduct(ORG, 'OWN-3', 'OWN-3');

      const outcome = await db.reconcileBaseListLocks(ORG, 1);

      expect(outcome).toEqual({ excess: 3, locked: 1 });
      expect(await locked()).toEqual(['T1a']);
    });

    it('is a steady state: a second run changes nothing', async () => {
      await adoptAllTiers();
      await db.reconcileBaseListLocks(ORG, 3);
      const before = await locked();

      expect(await db.reconcileBaseListLocks(ORG, 3)).toEqual({ excess: 2, locked: 2 });
      expect(await locked()).toEqual(before);
    });

    it("locks the caller's products only and leaves another organization's alone", async () => {
      await adoptAllTiers();
      await db.adoptBaseList(OTHER_ORG, {
        supplier: 'SIGMA',
        marginPct: 35,
        tierLevel: 3,
        room: 100,
      });
      await sql`UPDATE products SET locked_over_plan = true WHERE organization_id = ${OTHER_ORG}`;

      await db.reconcileBaseListLocks(ORG, 4);

      expect(await locked(ORG)).toEqual(['T3b']);
      expect(await locked(OTHER_ORG)).toHaveLength(5);
    });
  });

  describe('tenant isolation', () => {
    it("sync changes the caller's products and margin only, and counts only its own", async () => {
      await seedEntry({ barcode: '9300000000011', tier: 1, rrp: 10, sigma: 'S1' });
      const entryId = Number(
        (await sql`SELECT id FROM master_catalogue_entries WHERE barcode = '9300000000011'`)[0].id,
      );
      await adopt();
      // Org B holds an untouched and an edited product of the same entry.
      await sql`
        INSERT INTO products (organization_id, barcode, sku, name, cost_price, retail_price,
                              catalogue_entry_id, base_list_cost_price, base_list_retail_price,
                              updated_at)
        VALUES (${OTHER_ORG}, 'B-1', 'B-1', 'B one', 6.5, 10, ${entryId}, 6.5, 10, NOW()),
               (${OTHER_ORG}, 'B-2', 'B-2', 'B two', 1, 10, ${entryId}, 6.5, 10, NOW())`;
      await sql`UPDATE organizations SET base_list_margin_pct = 35 WHERE id = ${OTHER_ORG}`;
      await sql`UPDATE master_catalogue_entries SET rrp = 12`;
      const otherBefore = await products(OTHER_ORG);

      const outcome = await db.syncBaseList(ORG, 20);

      expect(outcome).toEqual({ marginPct: 20, updated: 1, skippedEdited: 0, retired: 0 });
      expect(await products(OTHER_ORG)).toEqual(otherBefore);
      const [other] = await sql`
        SELECT base_list_margin_pct AS margin FROM organizations WHERE id = ${OTHER_ORG}`;
      expect(other).toEqual({ margin: 35 });
      expect((await db.getBaseListState(OTHER_ORG, 1)).priceUpdatesAvailable).toBe(1);
      expect((await db.getBaseListState(ORG, 1)).priceUpdatesAvailable).toBe(0);
    });

    it("another organization's holdings never exclude an entry, and its rows stay untouched", async () => {
      await seedEntry({ barcode: '9300000000011', tier: 1, sigma: 'S1', alt: ['19300000000018'] });
      await seedOwnProduct(OTHER_ORG, '9300000000011', 'S1');
      await seedOwnProduct(OTHER_ORG, '19300000000018', 'OTHER-2');
      const otherBefore = await products(OTHER_ORG);

      const outcome = await adopt();

      expect(outcome).toMatchObject({ kind: 'SUCCESS', imported: 1 });
      expect(await products()).toHaveLength(1);
      expect(await products(OTHER_ORG)).toEqual(otherBefore);
    });

    it("another organization's SKU does not block the chosen SKU", async () => {
      await seedEntry({ barcode: '9300000000011', tier: 1, sigma: 'S1' });
      await seedOwnProduct(OTHER_ORG, 'ELSEWHERE', 'S1');

      expect(await adopt()).toMatchObject({ imported: 1 });
    });

    it('writes the organization record and brands of the caller only', async () => {
      await seedEntry({ barcode: '9300000000011', tier: 1, sigma: 'S1', brand: 'Acme' });

      await adopt();

      const [other] = await sql`
        SELECT base_list_supplier AS supplier, base_list_margin_pct AS margin
        FROM organizations WHERE id = ${OTHER_ORG}`;
      expect(other).toEqual({ supplier: null, margin: null });
      expect(await sql`SELECT id FROM brands WHERE organization_id = ${OTHER_ORG}`).toHaveLength(0);
    });

    it("creates and links brands for the caller's products only", async () => {
      await seedEntry({ barcode: '9300000000011', tier: 1, sigma: 'S1', brand: 'Acme' });
      // Org B holds two unbranded list products: one whose brand it has no row
      // for (a leaking INSERT would create it) and one whose brand row exists
      // (a leaking UPDATE would link it).
      const noBrandRow = await seedEntry({ barcode: '9300000000028', tier: 1, brand: 'Mu' });
      const hasBrandRow = await seedEntry({ barcode: '9300000000035', tier: 1, brand: 'Bee' });
      await sql`INSERT INTO brands (organization_id, name, source, updated_at)
                VALUES (${OTHER_ORG}, 'Bee', 'USER_ADDED', NOW())`;
      await sql`
        INSERT INTO products (organization_id, barcode, sku, name, cost_price, catalogue_entry_id, updated_at)
        VALUES (${OTHER_ORG}, '9300000000028', 'B1', 'B one', 1, ${noBrandRow}, NOW()),
               (${OTHER_ORG}, '9300000000035', 'B2', 'B two', 1, ${hasBrandRow}, NOW())`;

      await adopt();

      const otherProducts = await products(OTHER_ORG);
      expect(otherProducts.map((p) => p.brandId)).toEqual([null, null]);
      const otherBrands = await sql`SELECT name FROM brands WHERE organization_id = ${OTHER_ORG}`;
      expect(otherBrands).toEqual([{ name: 'Bee' }]);
      const [own] = await sql`
        SELECT b.name FROM products p JOIN brands b ON b.id = p.brand_id
        WHERE p.organization_id = ${ORG}`;
      expect(own).toEqual({ name: 'Acme' });
    });

    it('reports state for the caller only', async () => {
      await seedEntry({ barcode: '9300000000011', tier: 1, sigma: 'S1' });
      await seedOwnProduct(OTHER_ORG, 'X1', 'X1');
      await seedOwnProduct(OTHER_ORG, 'X2', 'X2');
      await adopt();

      const state = await db.getBaseListState(ORG, 1);
      const other = await db.getBaseListState(OTHER_ORG, 1);

      expect(state).toMatchObject({ supplier: 'SIGMA', marginPct: 35, productCount: 1 });
      expect(other).toMatchObject({ supplier: null, marginPct: null, productCount: 2 });
    });
  });

  describe('getBaseListState', () => {
    it('counts the active listed entries per supplier within the tier', async () => {
      await seedEntry({ barcode: '9300000000011', tier: 1, sigma: 'S1', api: '000001' });
      await seedEntry({ barcode: '9300000000028', tier: 2, sigma: 'S2' });
      await seedEntry({ barcode: '9300000000035', tier: 1, ch2: 'C3', retired: true });

      expect((await db.getBaseListState(ORG, 1)).availableBySupplier).toEqual({
        API: 1,
        SIGMA: 1,
        CH2: 0,
      });
      expect((await db.getBaseListState(ORG, 2)).availableBySupplier).toEqual({
        API: 1,
        SIGMA: 2,
        CH2: 0,
      });
    });

    it('reports an organization that has not adopted', async () => {
      expect(await db.getBaseListState(ORG, 1)).toEqual({
        supplier: null,
        marginPct: null,
        adoptedAt: null,
        productCount: 0,
        priceUpdatesAvailable: 0,
        availableBySupplier: { API: 0, SIGMA: 0, CH2: 0 },
      });
    });
  });
});
