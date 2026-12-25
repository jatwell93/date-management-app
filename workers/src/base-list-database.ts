import type { NeonQueryFunction } from '@neondatabase/serverless';
import { DEFAULT_BASE_LIST_MARGIN_PCT, type BaseListSupplier } from '../../shared/domain/base-list';
import { deriveSubscriptionAccess, type SubscriptionAccessRow } from './subscription-status';
import { resolveMaxSkus } from './utils/usage-limits';
import type { Env } from './types/env';

export interface BaseListState {
  supplier: BaseListSupplier | null;
  marginPct: number | null;
  adoptedAt: string | null;
  productCount: number;
  /** Untouched products whose catalogue entry now has a different retail price. */
  priceUpdatesAvailable: number;
  availableBySupplier: Record<BaseListSupplier, number>;
}

export interface AdoptBaseListWrite {
  supplier: BaseListSupplier;
  marginPct: number;
  /** 1 Free, 2 Starter, 3 Professional and above; resolved on the server. */
  tierLevel: number;
  /** SKU limit minus the live product count, never below zero. */
  room: number;
}

export type AdoptBaseListOutcome =
  | { kind: 'SUPPLIER_CONFLICT'; recordedSupplier: BaseListSupplier | null }
  | {
      kind: 'SUCCESS';
      imported: number;
      skippedNoSupplierSku: number;
      skippedLimit: number;
    };

export interface SyncBaseListOutcome {
  marginPct: number;
  updated: number;
  skippedEdited: number;
  retired: number;
}

export interface ReconcileLocksOutcome {
  /** Live products above the limit (0 when under it). */
  excess: number;
  /** Base-list products locked after the reconcile: the excess, or fewer when own products fill the plan. */
  locked: number;
}

export interface BaseListDatabase {
  getBaseListState(organizationId: string, tierLevel: number): Promise<BaseListState>;
  /** Freeze base-list products above `skuLimit` and unfreeze the rest (design decision 6). */
  reconcileBaseListLocks(organizationId: string, skuLimit: number): Promise<ReconcileLocksOutcome>;
  adoptBaseList(organizationId: string, input: AdoptBaseListWrite): Promise<AdoptBaseListOutcome>;
  /** `marginPct` null keeps the recorded margin (or the default when none is recorded). */
  syncBaseList(organizationId: string, marginPct: number | null): Promise<SyncBaseListOutcome>;
}

function toIsoStringOrNull(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function toSupplierOrNull(value: unknown): BaseListSupplier | null {
  return value === 'API' || value === 'SIGMA' || value === 'CH2' ? value : null;
}

async function readBaseListState(
  sql: NeonQueryFunction<false, false>,
  organizationId: string,
  tierLevel: number,
): Promise<BaseListState> {
  const rows = (await sql`
        SELECT o.base_list_supplier AS supplier,
               o.base_list_margin_pct AS "marginPct",
               o.base_list_adopted_at AS "adoptedAt",
               (SELECT COUNT(*)::int FROM products p
                WHERE p.organization_id = o.id AND p.removed_at IS NULL) AS "productCount",
               (SELECT COUNT(*)::int
                FROM products p
                JOIN master_catalogue_entries pe ON pe.id = p.catalogue_entry_id
                WHERE p.organization_id = o.id
                  AND p.removed_at IS NULL
                  AND pe.retired_at IS NULL
                  AND pe.rrp IS NOT NULL
                  AND NOT p.locked_over_plan
                  AND p.cost_price IS NOT DISTINCT FROM p.base_list_cost_price
                  AND p.retail_price IS NOT DISTINCT FROM p.base_list_retail_price
                  AND (pe.rrp IS DISTINCT FROM p.base_list_retail_price
                    OR ROUND(pe.rrp::numeric * (100 - COALESCE(o.base_list_margin_pct, ${DEFAULT_BASE_LIST_MARGIN_PCT}::int)) / 100, 2)::float8
                       IS DISTINCT FROM p.base_list_cost_price)) AS "priceUpdates",
               COUNT(e.id) FILTER (WHERE e.api_sku IS NOT NULL AND e.api_sku <> '')::int AS "api",
               COUNT(e.id) FILTER (WHERE e.sigma_sku IS NOT NULL AND e.sigma_sku <> '')::int AS "sigma",
               COUNT(e.id) FILTER (WHERE e.ch2_sku IS NOT NULL AND e.ch2_sku <> '')::int AS "ch2"
        FROM organizations o
        LEFT JOIN master_catalogue_entries e
          ON e.retired_at IS NULL
         AND e.base_tier IS NOT NULL
         AND e.base_tier <= ${tierLevel}
         AND e.rrp IS NOT NULL
        WHERE o.id = ${organizationId}
        GROUP BY o.id
      `) as Array<Record<string, unknown>>;
  const row: Record<string, unknown> = rows[0] ?? {};
  return {
    supplier: toSupplierOrNull(row.supplier),
    marginPct: row.marginPct == null ? null : Number(row.marginPct),
    adoptedAt: toIsoStringOrNull(row.adoptedAt),
    productCount: Number(row.productCount ?? 0),
    priceUpdatesAvailable: Number(row.priceUpdates ?? 0),
    availableBySupplier: {
      API: Number(row.api ?? 0),
      SIGMA: Number(row.sigma ?? 0),
      CH2: Number(row.ch2 ?? 0),
    },
  };
}

export function createBaseListDatabase(sql: NeonQueryFunction<false, false>): BaseListDatabase {
  return {
    getBaseListState: (organizationId, tierLevel) =>
      readBaseListState(sql, organizationId, tierLevel),

    /**
     * One set-based INSERT ... SELECT, ordered by tier then id (design decision 4).
     *
     * The organization row is claimed first: it records the supplier and margin,
     * and matches only when the organization has no supplier yet or has this
     * one, so a different supplier is refused without a read-then-write gap.
     *
     * Existing products win: an entry is skipped when the store already holds
     * its primary barcode, any alternate barcode, or the chosen supplier code
     * (`ON CONFLICT DO NOTHING` covers a race on the two unique indexes). The
     * `NOT EXISTS ... = ANY(alt_barcodes)` probe uses the
     * `(organization_id, barcode)` index once per entry.
     *
     * Two entries sharing a supplier code keep the lower tier, lower id.
     * Imported products record the entry and the prices as imported, so a later
     * sync can tell an untouched price from an edited one.
     */
    async adoptBaseList(organizationId, input) {
      const claimed = (await sql`
        UPDATE organizations
        SET base_list_supplier = ${input.supplier},
            base_list_margin_pct = ${input.marginPct},
            base_list_adopted_at = COALESCE(base_list_adopted_at, NOW())
        WHERE id = ${organizationId}
          AND (base_list_supplier IS NULL OR base_list_supplier = ${input.supplier})
        RETURNING id
      `) as Array<Record<string, unknown>>;
      if (claimed.length === 0) {
        const state = await readBaseListState(sql, organizationId, input.tierLevel);
        return { kind: 'SUPPLIER_CONFLICT', recordedSupplier: state.supplier };
      }

      const rows = await insertBaseListProducts(sql, organizationId, input);
      await linkBaseListBrands(sql, organizationId);

      return {
        kind: 'SUCCESS',
        imported: Number(rows[0]?.imported ?? 0),
        skippedNoSupplierSku: Number(rows[0]?.skippedNoSupplierSku ?? 0),
        skippedLimit: Number(rows[0]?.skippedLimit ?? 0),
      };
    },

    syncBaseList: (organizationId, marginPct) => syncBaseListPrices(sql, organizationId, marginPct),

    reconcileBaseListLocks: (organizationId, skuLimit) =>
      reconcileLocks(sql, organizationId, skuLimit),
  };
}

/**
 * Lock reconcile (design decision 6): one statement, so it is atomic.
 *
 * `excess` is the live product count (locked ones included) minus the limit. The
 * `excess` linked products with the highest tier then id are locked (Professional
 * rows first) and every other product is unlocked. Own products have no
 * `catalogue_entry_id`, so the join never offers them as candidates; when they
 * alone exceed the limit, fewer than `excess` rows exist and the store stays
 * over plan. Only rows whose flag changes are written, so a steady state writes
 * nothing. Everything is scoped to the organization.
 */
async function reconcileLocks(
  sql: NeonQueryFunction<false, false>,
  organizationId: string,
  skuLimit: number,
): Promise<ReconcileLocksOutcome> {
  const rows = (await sql`
    WITH excess AS (
      SELECT GREATEST(COUNT(*)::int - ${skuLimit}::int, 0) AS n
      FROM products
      WHERE organization_id = ${organizationId} AND removed_at IS NULL
    ),
    to_lock AS (
      SELECT p.id
      FROM products p
      JOIN master_catalogue_entries e ON e.id = p.catalogue_entry_id
      WHERE p.organization_id = ${organizationId}
        AND p.removed_at IS NULL
      ORDER BY e.base_tier DESC NULLS FIRST, e.id DESC
      LIMIT (SELECT n FROM excess)
    ),
    changed AS (
      UPDATE products p
      SET locked_over_plan = (p.id IN (SELECT id FROM to_lock))
      WHERE p.organization_id = ${organizationId}
        AND p.removed_at IS NULL
        AND p.locked_over_plan IS DISTINCT FROM (p.id IN (SELECT id FROM to_lock))
      RETURNING p.id
    )
    SELECT (SELECT n FROM excess)::int AS excess,
           (SELECT COUNT(*) FROM to_lock)::int AS locked
  `) as Array<Record<string, unknown>>;
  return { excess: Number(rows[0]?.excess ?? 0), locked: Number(rows[0]?.locked ?? 0) };
}

/**
 * Reconcile an organization's locks against the limit of its current tier. Used
 * where no request resolved the tier already (the Stripe tier-change path).
 */
export async function reconcileBaseListLocksForTier(
  sql: NeonQueryFunction<false, false>,
  organizationId: string,
  env: Env,
): Promise<ReconcileLocksOutcome> {
  const rows = (await sql`
    SELECT tier_level, status, trial_end_date, current_period_end,
           cancel_at_period_end, past_due_since
    FROM subscription_tiers
    WHERE organization_id = ${organizationId}
    ORDER BY created_at DESC
    LIMIT 1
  `) as SubscriptionAccessRow[];
  const tier = deriveSubscriptionAccess(rows[0]).effectiveTier;
  return reconcileLocks(sql, organizationId, resolveMaxSkus(tier, env));
}

/**
 * Price sync (design decision 5): one statement. The optional margin is written
 * to the organization first (same statement, so a failure leaves both unchanged)
 * and the untouched products are re-estimated at it.
 *
 * "Untouched" means cost and retail still equal the imported snapshot. Only
 * products whose new retail or cost would differ are written, so an untouched
 * product on an unchanged price is neither updated nor counted. Edited products
 * with an active entry are counted as skipped, products whose entry is retired
 * as retired; neither is written. Every read and write is scoped to the
 * organization.
 */
async function syncBaseListPrices(
  sql: NeonQueryFunction<false, false>,
  organizationId: string,
  marginPct: number | null,
): Promise<SyncBaseListOutcome> {
  const rows = (await sql`
    WITH org AS (
      UPDATE organizations
      SET base_list_margin_pct = COALESCE(${marginPct}::int, base_list_margin_pct)
      WHERE id = ${organizationId}
      RETURNING COALESCE(base_list_margin_pct, ${DEFAULT_BASE_LIST_MARGIN_PCT}::int) AS margin
    ),
    updated AS (
      UPDATE products p
      SET retail_price = e.rrp,
          cost_price = ROUND(e.rrp::numeric * (100 - org.margin) / 100, 2)::float8,
          base_list_retail_price = e.rrp,
          base_list_cost_price = ROUND(e.rrp::numeric * (100 - org.margin) / 100, 2)::float8,
          updated_at = NOW()
      FROM master_catalogue_entries e, org
      WHERE p.organization_id = ${organizationId}
        AND p.removed_at IS NULL
        AND e.id = p.catalogue_entry_id
        AND e.retired_at IS NULL
        AND e.rrp IS NOT NULL
        AND NOT p.locked_over_plan
        AND p.cost_price IS NOT DISTINCT FROM p.base_list_cost_price
        AND p.retail_price IS NOT DISTINCT FROM p.base_list_retail_price
        AND (e.rrp IS DISTINCT FROM p.base_list_retail_price
          OR ROUND(e.rrp::numeric * (100 - org.margin) / 100, 2)::float8
             IS DISTINCT FROM p.base_list_cost_price)
      RETURNING p.id
    )
    SELECT (SELECT COUNT(*) FROM updated)::int AS updated,
           (SELECT COUNT(*) FROM products p
              JOIN master_catalogue_entries e ON e.id = p.catalogue_entry_id
             WHERE p.organization_id = ${organizationId}
               AND p.removed_at IS NULL
               AND e.retired_at IS NULL
               AND NOT p.locked_over_plan
               AND (p.cost_price IS DISTINCT FROM p.base_list_cost_price
                 OR p.retail_price IS DISTINCT FROM p.base_list_retail_price))::int
             AS "skippedEdited",
           (SELECT COUNT(*) FROM products p
              JOIN master_catalogue_entries e ON e.id = p.catalogue_entry_id
             WHERE p.organization_id = ${organizationId}
               AND p.removed_at IS NULL
               AND e.retired_at IS NOT NULL)::int AS retired,
           (SELECT margin FROM org) AS margin
  `) as Array<Record<string, unknown>>;
  const row = rows[0] ?? {};
  return {
    marginPct: Number(row.margin ?? DEFAULT_BASE_LIST_MARGIN_PCT),
    updated: Number(row.updated ?? 0),
    skippedEdited: Number(row.skippedEdited ?? 0),
    retired: Number(row.retired ?? 0),
  };
}

/**
 * The single insert statement of adoptBaseList: one row of counts.
 *
 * Its `NOT EXISTS` probes deliberately read removed products too (no
 * `removed_at` filter): that is what stops a top-up adding one back.
 */
async function insertBaseListProducts(
  sql: NeonQueryFunction<false, false>,
  organizationId: string,
  input: AdoptBaseListWrite,
): Promise<Array<Record<string, unknown>>> {
  return (await sql`
        WITH allowed AS (
          SELECT e.id, e.barcode, e.description, e.brand_name, e.rrp, e.base_tier,
                 CASE ${input.supplier}::text
                   WHEN 'API' THEN e.api_sku
                   WHEN 'SIGMA' THEN e.sigma_sku
                   ELSE e.ch2_sku
                 END AS sku
          FROM master_catalogue_entries e
          WHERE e.retired_at IS NULL
            AND e.base_tier IS NOT NULL
            AND e.base_tier <= ${input.tierLevel}::int
            AND e.rrp IS NOT NULL
            AND NOT EXISTS (
              SELECT 1 FROM products p
              WHERE p.organization_id = ${organizationId}
                AND (p.barcode = e.barcode OR p.barcode = ANY(e.alt_barcodes))
            )
        ),
        supplied AS (
          SELECT DISTINCT ON (a.sku) a.*
          FROM allowed a
          WHERE a.sku IS NOT NULL AND a.sku <> ''
            AND NOT EXISTS (
              SELECT 1 FROM products p
              WHERE p.organization_id = ${organizationId} AND p.sku = a.sku
            )
          ORDER BY a.sku, a.base_tier, a.id
        ),
        chosen AS (
          SELECT * FROM supplied ORDER BY base_tier, id LIMIT ${input.room}::int
        ),
        inserted AS (
          INSERT INTO products (
            organization_id, barcode, sku, name, cost_price, retail_price,
            catalogue_entry_id, base_list_cost_price, base_list_retail_price,
            created_at, updated_at
          )
          SELECT ${organizationId}, c.barcode, c.sku, c.description,
                 ROUND(c.rrp::numeric * (100 - ${input.marginPct}::int) / 100, 2)::float8,
                 c.rrp, c.id,
                 ROUND(c.rrp::numeric * (100 - ${input.marginPct}::int) / 100, 2)::float8,
                 c.rrp, NOW(), NOW()
          FROM chosen c
          ORDER BY c.base_tier, c.id
          ON CONFLICT DO NOTHING
          RETURNING id
        )
        SELECT (SELECT COUNT(*) FROM inserted)::int AS imported,
               (SELECT COUNT(*) FROM allowed WHERE sku IS NULL OR sku = '')::int
                 AS "skippedNoSupplierSku",
               ((SELECT COUNT(*) FROM supplied) - (SELECT COUNT(*) FROM chosen))::int
                 AS "skippedLimit"
      `) as Array<Record<string, unknown>>;
}

/**
 * Create the organization's missing brands from its base-list products' catalogue
 * entries (`source = 'REFERENCE'`, no tenant supplier) and link products to them.
 *
 * This is a second statement because a data-modifying CTE cannot see rows another
 * CTE of the same statement inserted. It only touches this organization's linked
 * products that have no brand yet, so a run that stopped between the two
 * statements is repaired by the next one, and a re-run changes nothing.
 */
async function linkBaseListBrands(
  sql: NeonQueryFunction<false, false>,
  organizationId: string,
): Promise<void> {
  await sql`
    INSERT INTO brands (organization_id, name, source, created_at, updated_at)
    SELECT DISTINCT p.organization_id, e.brand_name, 'REFERENCE', NOW(), NOW()
    FROM products p
    JOIN master_catalogue_entries e ON e.id = p.catalogue_entry_id
    WHERE p.organization_id = ${organizationId}
      AND p.brand_id IS NULL
      AND e.brand_name <> ''
    ON CONFLICT (organization_id, name) DO NOTHING
  `;
  await sql`
    UPDATE products p
    SET brand_id = b.id
    FROM master_catalogue_entries e, brands b
    WHERE p.organization_id = ${organizationId}
      AND p.brand_id IS NULL
      AND e.id = p.catalogue_entry_id
      AND b.organization_id = p.organization_id
      AND b.name = e.brand_name
  `;
}
