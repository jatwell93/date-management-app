/**
 * Real-SQL coverage for migration 0021 (openspec change add-base-sku-list).
 *
 * The migration files are executed as written against a database migrated
 * through 0020. `test:migrations:e2e` proves 0021 applies and replays on a real
 * cluster; this pins what it does to the schema and to existing rows:
 *
 *   - it adds the catalogue tier and alternate-barcode columns, the product
 *     provenance and lock columns, and the organization supplier and margin
 *     columns, without changing a single existing row's values;
 *   - the CHECK constraints refuse a bad tier, supplier and margin;
 *   - deleting a catalogue entry detaches products instead of deleting them;
 *   - replaying the up migration over its own result is a no-op;
 *   - the down migration removes exactly what the up added and leaves
 *     `products.retail_price` (migration 0003) and its data intact.
 *
 * Runs under `vitest.node.config.mts` (`*.node.test.ts`, `npm run test:db`)
 * because pglite is WASM and needs a Node runtime.
 */
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createPgliteHarness, seedOrganization, type PgliteHarness } from './__tests__/pglite-db';

const MIGRATIONS = path.join(__dirname, '..', '..', 'database', 'migrations');

const NEW_COLUMNS: ReadonlyArray<readonly [table: string, column: string]> = [
  ['master_catalogue_entries', 'base_tier'],
  ['master_catalogue_entries', 'alt_barcodes'],
  ['products', 'catalogue_entry_id'],
  ['products', 'base_list_cost_price'],
  ['products', 'base_list_retail_price'],
  ['products', 'locked_over_plan'],
  ['organizations', 'base_list_supplier'],
  ['organizations', 'base_list_margin_pct'],
  ['organizations', 'base_list_adopted_at'],
];

describe('migration 0021 — base SKU list columns (real SQL)', () => {
  let harness: PgliteHarness;
  let upSql: string;
  let downSql: string;

  beforeAll(async () => {
    upSql = await readFile(path.join(MIGRATIONS, '0021_add_base_sku_list.up.sql'), 'utf8');
    downSql = await readFile(path.join(MIGRATIONS, '0021_add_base_sku_list.down.sql'), 'utf8');
  });

  beforeEach(async () => {
    // A fresh clone per test: each case applies or reverses 0021 itself.
    harness = await createPgliteHarness({ through: '0020' });
    await seedOrganization(harness.pg, 'org-a', 'Org A');
  }, 120_000);

  afterEach(async () => {
    await harness.close();
  });

  const columnNames = async (table: string): Promise<string[]> => {
    const result = await harness.pg.query<{ column_name: string }>(
      `SELECT column_name FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = $1`,
      [table],
    );
    return result.rows.map((row) => row.column_name);
  };

  const hasColumn = async (table: string, column: string): Promise<boolean> =>
    (await columnNames(table)).includes(column);

  const seedProduct = async (): Promise<void> => {
    await harness.pg.query(
      `INSERT INTO products (organization_id, barcode, sku, name, cost_price, retail_price, updated_at)
       VALUES ('org-a', '9300000000001', 'SKU-1', 'Existing product', 6.5, 10, NOW())`,
    );
  };

  it('adds every new column and leaves existing rows unchanged', async () => {
    await seedProduct();
    await harness.pg.exec(upSql);

    for (const [table, column] of NEW_COLUMNS) {
      expect(await hasColumn(table, column), `${table}.${column}`).toBe(true);
    }

    const product = await harness.pg.query<{
      cost_price: number;
      retail_price: number;
      locked_over_plan: boolean;
      catalogue_entry_id: number | null;
      base_list_cost_price: number | null;
      base_list_retail_price: number | null;
    }>(
      `SELECT cost_price, retail_price, locked_over_plan, catalogue_entry_id,
              base_list_cost_price, base_list_retail_price
         FROM products WHERE sku = 'SKU-1'`,
    );
    expect(product.rows[0]).toEqual({
      cost_price: 6.5,
      retail_price: 10,
      locked_over_plan: false,
      catalogue_entry_id: null,
      base_list_cost_price: null,
      base_list_retail_price: null,
    });

    const org = await harness.pg.query<{
      base_list_supplier: string | null;
      base_list_margin_pct: number | null;
      base_list_adopted_at: string | null;
    }>(
      `SELECT base_list_supplier, base_list_margin_pct, base_list_adopted_at::text
         FROM organizations WHERE id = 'org-a'`,
    );
    expect(org.rows[0]).toEqual({
      base_list_supplier: null,
      base_list_margin_pct: null,
      base_list_adopted_at: null,
    });
  });

  it('defaults alt_barcodes to an empty array on catalogue rows that predate it', async () => {
    await harness.pg.query(
      `INSERT INTO master_catalogue_entries (barcode, description, brand_name)
       VALUES ('9300000000002', 'Old entry', 'BRAND')`,
    );
    await harness.pg.exec(upSql);

    const result = await harness.pg.query<{ alt_barcodes: string[]; base_tier: number | null }>(
      `SELECT alt_barcodes, base_tier FROM master_catalogue_entries WHERE barcode = '9300000000002'`,
    );
    expect(result.rows[0]).toEqual({ alt_barcodes: [], base_tier: null });
  });

  it('refuses a tier, supplier or margin outside the allowed values', async () => {
    await harness.pg.exec(upSql);

    await expect(
      harness.pg.query(
        `INSERT INTO master_catalogue_entries (barcode, description, brand_name, base_tier)
         VALUES ('9300000000003', 'Bad tier', 'BRAND', 4)`,
      ),
    ).rejects.toThrow(/base_tier/);

    await expect(
      harness.pg.query(`UPDATE organizations SET base_list_supplier = 'ACME' WHERE id = 'org-a'`),
    ).rejects.toThrow(/base_list_supplier/);

    await expect(
      harness.pg.query(`UPDATE organizations SET base_list_margin_pct = 95 WHERE id = 'org-a'`),
    ).rejects.toThrow(/base_list_margin_pct/);

    await harness.pg.query(
      `UPDATE organizations SET base_list_supplier = 'SIGMA', base_list_margin_pct = 35 WHERE id = 'org-a'`,
    );
  });

  it('matches an alternate barcode by containment', async () => {
    await harness.pg.exec(upSql);
    await harness.pg.query(
      `INSERT INTO master_catalogue_entries (barcode, description, brand_name, alt_barcodes)
       VALUES ('9300000000004', 'Has alternates', 'BRAND', ARRAY['19300000000001', '9300000000099'])`,
    );

    const hit = await harness.pg.query(
      `SELECT barcode FROM master_catalogue_entries WHERE alt_barcodes @> ARRAY[$1]::text[]`,
      ['9300000000099'],
    );
    expect(hit.rows).toEqual([{ barcode: '9300000000004' }]);
  });

  it('detaches products when their catalogue entry is deleted', async () => {
    await harness.pg.exec(upSql);
    const entry = await harness.pg.query<{ id: number }>(
      `INSERT INTO master_catalogue_entries (barcode, description, brand_name)
       VALUES ('9300000000005', 'Entry', 'BRAND') RETURNING id`,
    );
    await harness.pg.query(
      `INSERT INTO products (organization_id, barcode, sku, name, cost_price, catalogue_entry_id, updated_at)
       VALUES ('org-a', '9300000000005', 'SKU-5', 'Adopted', 5, $1, NOW())`,
      [entry.rows[0]?.id],
    );

    await harness.pg.query('DELETE FROM master_catalogue_entries WHERE id = $1', [
      entry.rows[0]?.id,
    ]);

    const product = await harness.pg.query<{ catalogue_entry_id: number | null }>(
      `SELECT catalogue_entry_id FROM products WHERE sku = 'SKU-5'`,
    );
    expect(product.rows).toEqual([{ catalogue_entry_id: null }]);
  });

  it('is a no-op when replayed over its own result', async () => {
    await seedProduct();
    await harness.pg.exec(upSql);
    await harness.pg.query(`UPDATE products SET locked_over_plan = true WHERE sku = 'SKU-1'`);

    await harness.pg.exec(upSql);

    const product = await harness.pg.query<{ locked_over_plan: boolean }>(
      `SELECT locked_over_plan FROM products WHERE sku = 'SKU-1'`,
    );
    expect(product.rows).toEqual([{ locked_over_plan: true }]);
  });

  it('the down migration removes what the up added and keeps retail_price and its data', async () => {
    const before = {
      catalogue: (await columnNames('master_catalogue_entries')).sort(),
      products: (await columnNames('products')).sort(),
      organizations: (await columnNames('organizations')).sort(),
    };
    await seedProduct();
    await harness.pg.exec(upSql);

    await harness.pg.exec(downSql);

    for (const [table, column] of NEW_COLUMNS) {
      expect(await hasColumn(table, column), `${table}.${column}`).toBe(false);
    }
    expect((await columnNames('master_catalogue_entries')).sort()).toEqual(before.catalogue);
    expect((await columnNames('products')).sort()).toEqual(before.products);
    expect((await columnNames('organizations')).sort()).toEqual(before.organizations);

    // products.retail_price belongs to migration 0003 and must survive 0021's rollback.
    expect(await hasColumn('products', 'retail_price')).toBe(true);
    const product = await harness.pg.query<{ retail_price: number; cost_price: number }>(
      `SELECT retail_price, cost_price FROM products WHERE sku = 'SKU-1'`,
    );
    expect(product.rows).toEqual([{ retail_price: 10, cost_price: 6.5 }]);

    // Replaying the down migration is also a no-op.
    await harness.pg.exec(downSql);
  });
});
