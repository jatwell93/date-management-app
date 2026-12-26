/**
 * Base SKU list: the request rules and result shapes shared by the Worker and
 * the frontend (openspec change `add-base-sku-list`).
 *
 * A store adopts the owner's tiered starter catalogue with one supplier and a
 * target gross margin. Cost is estimated as `round(rrp * (1 - margin / 100), 2)`;
 * the SQL does that rounding, so this module only validates the inputs.
 */

export const BASE_LIST_SUPPLIERS = ['API', 'SIGMA', 'CH2'] as const;
export type BaseListSupplier = (typeof BASE_LIST_SUPPLIERS)[number];

export const DEFAULT_BASE_LIST_MARGIN_PCT = 35;
export const DEFAULT_BASE_LIST_SUPPLIER = 'SIGMA' as const;
export const MIN_BASE_LIST_MARGIN_PCT = 0;
export const MAX_BASE_LIST_MARGIN_PCT = 90;

/** What the client may send. Anything else in the payload is ignored. */
export interface AdoptBaseListInput {
  supplier: BaseListSupplier;
  marginPct: number;
}

export type ParseAdoptResult =
  { ok: true; value: AdoptBaseListInput } | { ok: false; error: string };

export interface AdoptBaseListResult {
  supplier: BaseListSupplier;
  marginPct: number;
  /** Products created by this call. */
  imported: number;
  /** Allowed entries left out because they have no code for the chosen supplier. */
  skippedNoSupplierSku: number;
  /** Importable entries left out because the SKU limit was reached. */
  skippedLimit: number;
  limitReached: boolean;
}

/** What a sync request may carry: an optional new margin, applied before the sync. */
export interface SyncBaseListInput {
  marginPct: number | null;
}

export type ParseSyncResult = { ok: true; value: SyncBaseListInput } | { ok: false; error: string };

export interface SyncBaseListResult {
  /** The margin costs were estimated at (the recorded one, or the default). */
  marginPct: number;
  /** Untouched products whose retail price and estimated cost were refreshed. */
  updated: number;
  /** Products the store edited, left alone. */
  skippedEdited: number;
  /** Products whose catalogue entry was retired, left alone. */
  retired: number;
}

export interface BaseListStatus {
  /** Untouched base-list products whose catalogue entry has a newer retail price. */
  priceUpdatesAvailable: number;
  supplier: BaseListSupplier | null;
  marginPct: number | null;
  adoptedAt: string | null;
  tier: string;
  /** 1 Free, 2 Starter, 3 Professional and above. */
  tierLevel: number;
  productCount: number;
  skuLimit: number;
  overPlan: boolean;
  /** Active listed entries within the tier that carry each supplier's code. */
  availableBySupplier: Record<BaseListSupplier, number>;
}

/** A product create refused because the plan's product limit is reached. */
export const SKU_LIMIT_CODE = 'SKU_LIMIT';

/** A scan lookup that matched a product frozen by the plan's product limit. */
export const PRODUCT_OVER_PLAN_CODE = 'PRODUCT_OVER_PLAN';
export const PRODUCT_OVER_PLAN_MESSAGE = 'This product is unavailable on your current plan.';

/**
 * The base-list tier level a subscription tier unlocks: Free rows for Free, Free
 * and Starter rows for Starter, every listed row for Professional and above.
 * An unknown tier gets the smallest allowance.
 */
export function baseListTierLevel(tier: string): number {
  switch (tier) {
    case 'starter':
      return 2;
    case 'professional':
    case 'enterprise':
      return 3;
    default:
      return 1;
  }
}

function parseSupplier(value: unknown): BaseListSupplier | null {
  if (typeof value !== 'string') return null;
  const upper = value.trim().toUpperCase();
  return (BASE_LIST_SUPPLIERS as readonly string[]).includes(upper)
    ? (upper as BaseListSupplier)
    : null;
}

function parseMargin(value: unknown): number | null {
  if (value === undefined || value === null) return DEFAULT_BASE_LIST_MARGIN_PCT;
  if (typeof value !== 'number' || !Number.isInteger(value)) return null;
  if (value < MIN_BASE_LIST_MARGIN_PCT || value > MAX_BASE_LIST_MARGIN_PCT) return null;
  return value;
}

/** Validate a sync request body: `marginPct` is optional, and null leaves the margin as recorded. */
export function parseSyncBaseListBody(body: Record<string, unknown>): ParseSyncResult {
  if (body.marginPct === undefined || body.marginPct === null) {
    return { ok: true, value: { marginPct: null } };
  }
  const marginPct = parseMargin(body.marginPct);
  if (marginPct === null) {
    return {
      ok: false,
      error: `marginPct must be a whole number from ${MIN_BASE_LIST_MARGIN_PCT} to ${MAX_BASE_LIST_MARGIN_PCT}`,
    };
  }
  return { ok: true, value: { marginPct } };
}

/**
 * Validate an adopt request body. The organization, tier and limit are never
 * read from it: they come from the authenticated session.
 */
export function parseAdoptBaseListBody(body: Record<string, unknown>): ParseAdoptResult {
  const supplier = parseSupplier(body.supplier);
  if (supplier === null) {
    return { ok: false, error: `supplier must be one of ${BASE_LIST_SUPPLIERS.join(', ')}` };
  }
  const marginPct = parseMargin(body.marginPct);
  if (marginPct === null) {
    return {
      ok: false,
      error: `marginPct must be a whole number from ${MIN_BASE_LIST_MARGIN_PCT} to ${MAX_BASE_LIST_MARGIN_PCT}`,
    };
  }
  return { ok: true, value: { supplier, marginPct } };
}
