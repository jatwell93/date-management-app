/**
 * Real-SQL coverage for alternate-barcode enrichment (openspec change add-base-sku-list,
 * task 3.3): after the primary-barcode lookup misses, enrichment matches an active
 * catalogue entry whose `alt_barcodes` holds the product's barcode.
 *
 * Runs under `vitest.node.config.mts` (`*.node.test.ts`, `npm run test:db`).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { NeonQueryFunction } from '@neondatabase/serverless';
import { enrichImportedProductsSafely } from './catalogue-import';
import type { Database } from '../database';
import {
  createPgliteHarness,
  createTaggedSql,
  seedOrganization,
  type PgliteHarness,
} from '../__tests__/pglite-db';

const ORG = 'org-a';

interface EntrySeed {
  barcode: string;
  brand: string;
  alt?: string[];
  api?: string;
  retired?: boolean;
}

describe('catalogue enrichment by alternate barcode (real SQL)', () => {
  let harness: PgliteHarness;
  let sql: NeonQueryFunction<false, false>;

  beforeAll(async () => {
    harness = await createPgliteHarness();
    sql = createTaggedSql(harness.pg);
  }, 60_000);

  afterAll(async () => {
    await harness.close();
  });

  beforeEach(async () => {
    await sql`DELETE FROM catalogue_corrections`;
    await sql`DELETE FROM products`;
    await sql`DELETE FROM brands`;
    await sql`DELETE FROM master_catalogue_entries`;
    await sql`DELETE FROM organizations`;
    await seedOrganization(harness.pg, ORG, 'Org A');
  });

  const seedEntry = async (entry: EntrySeed) => {
    const alt = `{${(entry.alt ?? []).join(',')}}`;
    await sql`
      INSERT INTO master_catalogue_entries
        (barcode, description, api_sku, brand_name, manufacturer_name, alt_barcodes, retired_at,
         updated_at)
      VALUES (${entry.barcode}, ${`Item ${entry.barcode}`}, ${entry.api ?? null}, ${entry.brand},
              ${`${entry.brand} Pty`}, ${alt}::text[],
              ${entry.retired ? new Date('2026-01-01T00:00:00Z').toISOString() : null}, NOW())`;
  };

  const enrich = async (sku: string, barcode: string) => {
    await sql`
      INSERT INTO products (organization_id, barcode, sku, name, cost_price, updated_at)
      VALUES (${ORG}, ${barcode}, ${sku}, 'Own product', 1, NOW())`;
    await enrichImportedProductsSafely({ sql } as unknown as Database, ORG, [
      { rowNumber: 2, sku, name: 'Own product', barcode, costPrice: 1, retailPrice: null },
    ]);
    const rows = await sql`
      SELECT b.name AS "brand", b.suggested_supplier_name AS "supplier"
      FROM products p LEFT JOIN brands b ON b.id = p.brand_id
      WHERE p.organization_id = ${ORG} AND p.barcode = ${barcode}`;
    return rows[0] as { brand: string | null; supplier: string | null };
  };

  it('enriches a product whose barcode is only an alternate barcode of an active entry', async () => {
    await seedEntry({ barcode: '9300000000011', brand: 'Acme', alt: ['9300000000099'] });

    expect(await enrich('X1', '9300000000099')).toEqual({
      brand: 'Acme',
      supplier: 'Acme Pty',
    });
  });

  it('does not match an alternate barcode of a retired entry', async () => {
    await seedEntry({
      barcode: '9300000000011',
      brand: 'Acme',
      alt: ['9300000000099'],
      retired: true,
    });

    expect(await enrich('X1', '9300000000099')).toEqual({ brand: null, supplier: null });
  });

  it('prefers the primary barcode over an alternate barcode', async () => {
    await seedEntry({ barcode: '9300000000011', brand: 'Primary' });
    await seedEntry({ barcode: '9300000000028', brand: 'Other', alt: ['9300000000011'] });

    expect((await enrich('X1', '9300000000011')).brand).toBe('Primary');
  });

  it('still matches by wholesaler SKU when no barcode matches', async () => {
    await seedEntry({ barcode: '9300000000011', brand: 'Acme', api: '123456' });

    expect((await enrich('123456', '9300000000077')).brand).toBe('Acme');
  });

  it('leaves a barcode held as an alternate by two active entries unmatched', async () => {
    await seedEntry({ barcode: '9300000000011', brand: 'One', alt: ['9300000000099'] });
    await seedEntry({ barcode: '9300000000028', brand: 'Two', alt: ['9300000000099'] });

    expect((await enrich('X1', '9300000000099')).brand).toBeNull();
  });
});
