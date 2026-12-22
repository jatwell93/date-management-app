/**
 * Real-SQL coverage for locked products leaving lookup (openspec change
 * add-base-sku-list, task 5.2).
 *
 * Read paths the add-expiry flow uses, and what each does with a product locked
 * over plan (`products.locked_over_plan`):
 *   GET /api/products/by-barcode/:barcode  findProductByBarcode  -> not found
 *   GET /api/products/by-sku/:sku          findProductBySku      -> not found
 *   GET /api/products (search and list)    findProducts + countProducts(visibleOnly) -> left out
 *   GET /api/inventory-items/by-barcode    findProductByBarcode(includeLocked) -> still resolves
 *   inventory item reads by product id     findInventoryItemsByProductId -> unchanged
 *
 * Each exclusion was mutation-verified by removing its lock predicate.
 *
 * Runs under `vitest.node.config.mts` (`*.node.test.ts`, `npm run test:db`).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { NeonQueryFunction } from '@neondatabase/serverless';
import type { Env } from './types/env';
import {
  createPgliteHarness,
  createTaggedSql,
  seedOrganization,
  type PgliteHarness,
} from './__tests__/pglite-db';

const sqlHolder = vi.hoisted(() => ({ current: null as unknown }));

vi.mock('@neondatabase/serverless', () => ({
  neon: vi.fn(() => sqlHolder.current),
}));

import { createWorkersDatabase } from './database';

const ORG = 'org-a';

function makeDb() {
  return createWorkersDatabase({ NEON_CONNECTION_STRING: 'postgres://test' } as Env);
}

describe('locked products leave lookup (real SQL)', () => {
  let harness: PgliteHarness;
  let sql: NeonQueryFunction<false, false>;
  let lockedId: number;
  let openId: number;

  beforeAll(async () => {
    harness = await createPgliteHarness();
    sql = createTaggedSql(harness.pg);
    sqlHolder.current = sql;
    await seedOrganization(harness.pg, ORG, 'Org A');
  });

  afterAll(async () => {
    await harness.close();
  });

  beforeEach(async () => {
    await sql`DELETE FROM inventory_items`;
    await sql`DELETE FROM products`;
    await sql`DELETE FROM store_areas`;

    const locked = await sql`
      INSERT INTO products (organization_id, barcode, sku, name, cost_price, locked_over_plan, updated_at)
      VALUES (${ORG}, 'BAR-LOCKED', 'SKU-LOCKED', 'Frozen Widget', 5, true, NOW())
      RETURNING id`;
    lockedId = Number(locked[0].id);
    const open = await sql`
      INSERT INTO products (organization_id, barcode, sku, name, cost_price, updated_at)
      VALUES (${ORG}, 'BAR-OPEN', 'SKU-OPEN', 'Open Widget', 5, NOW())
      RETURNING id`;
    openId = Number(open[0].id);

    const area = await sql`
      INSERT INTO store_areas (organization_id, name, updated_at) VALUES (${ORG}, 'Aisle', NOW())
      RETURNING id`;
    await sql`
      INSERT INTO inventory_items (organization_id, product_id, location_id, expiry_date, status, updated_at)
      VALUES (${ORG}, ${lockedId}, ${Number(area[0].id)}, CURRENT_DATE + 10, 'Active', NOW())`;
  });

  it('barcode lookup does not find a locked product but finds an open one', async () => {
    expect(await makeDb().findProductByBarcode(ORG, 'BAR-LOCKED')).toBeNull();
    expect((await makeDb().findProductByBarcode(ORG, 'BAR-OPEN'))?.id).toBe(openId);
  });

  it('barcode lookup finds a locked product when asked to include locked ones', async () => {
    const found = await makeDb().findProductByBarcode(ORG, 'BAR-LOCKED', { includeLocked: true });
    expect(found?.id).toBe(lockedId);
  });

  it('sku lookup does not find a locked product but finds an open one', async () => {
    expect(await makeDb().findProductBySku(ORG, 'SKU-LOCKED')).toBeNull();
    expect((await makeDb().findProductBySku(ORG, 'SKU-OPEN'))?.id).toBe(openId);
  });

  it('sku lookup finds a locked product only for its own organization when asked', async () => {
    const include = { includeLocked: true };
    expect((await makeDb().findProductBySku(ORG, 'SKU-LOCKED', include))?.id).toBe(lockedId);
    expect(await makeDb().findProductBySku('other-org', 'SKU-LOCKED', include)).toBeNull();
  });

  it('the product list leaves locked products out', async () => {
    const list = await makeDb().findProducts(ORG);
    expect(list.map((p) => p.id)).toEqual([openId]);
  });

  it('product search leaves locked products out', async () => {
    const list = await makeDb().findProducts(ORG, { search: 'Widget' });
    expect(list.map((p) => p.id)).toEqual([openId]);
  });

  it('countProducts counts locked products unless visibleOnly is set', async () => {
    const db = makeDb();
    expect(await db.countProducts(ORG)).toBe(2);
    expect(await db.countProducts(ORG, undefined, true)).toBe(1);
    expect(await db.countProducts(ORG, 'Widget')).toBe(2);
    expect(await db.countProducts(ORG, 'Widget', true)).toBe(1);
  });

  it('existing expiries on a locked product still resolve', async () => {
    const product = await makeDb().findProductByBarcode(ORG, 'BAR-LOCKED', {
      includeLocked: true,
    });
    const items = await makeDb().findInventoryItemsByProductId(ORG, product!.id);
    expect(items).toHaveLength(1);
  });
});
