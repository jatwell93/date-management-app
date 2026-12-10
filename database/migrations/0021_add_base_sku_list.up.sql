-- Migration 0021: base SKU list for new stores (openspec change add-base-sku-list).
--
-- The owner's tiered starter catalogue lives in the existing global
-- `master_catalogue_entries` table. Stores adopt it into `products`, estimating
-- cost from a margin they choose, and a downgrade locks (never deletes) the
-- list products that no longer fit the tier.
--
-- Naming note: in `master_catalogue_entries`, `category` holds the owner's
-- DEPARTMENT and `sub_category` holds the owner's CATEGORY. The columns are not
-- renamed so that import enrichment is untouched; the seeder maps the sheet's
-- "Department Description" / "Category Description" headers onto them.
--
-- `products.retail_price` already exists (migration 0003) and is reused: this
-- migration neither adds nor drops it.
--
-- Idempotent on replay: every object is `IF NOT EXISTS`, and foreign keys and
-- CHECKs are declared inline in `ADD COLUMN`, so a replay over its own result
-- (the forward-fix path in `e2e.test.ts`) is a no-op. No existing row changes,
-- so there is no backfill.

-- Catalogue: which tier first includes an entry, and the extra barcodes parsed
-- from the owner's Aliases column.
--   base_tier: 1 = Free, 2 = Starter, 3 = Professional, NULL = not in the list.
--   alt_barcodes: matched by enrichment with `alt_barcodes @> ARRAY[$1]::text[]`
--   (a containment predicate the GIN index serves; `= ANY(...)` would not use it).
ALTER TABLE master_catalogue_entries
  ADD COLUMN IF NOT EXISTS base_tier smallint CHECK (base_tier IN (1, 2, 3)),
  ADD COLUMN IF NOT EXISTS alt_barcodes text[] NOT NULL DEFAULT '{}';

-- Not unique on purpose: tiers are shared by many entries.
CREATE INDEX IF NOT EXISTS idx_master_catalogue_entries_base_tier
  ON master_catalogue_entries (base_tier)
  WHERE base_tier IS NOT NULL AND retired_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_master_catalogue_entries_alt_barcodes
  ON master_catalogue_entries USING gin (alt_barcodes);

-- Products: where a base-list product came from, the prices last imported (so
-- sync can tell an untouched price from an edited one), and the over-plan lock.
-- Own uploads leave the three source columns NULL.
ALTER TABLE products
  ADD COLUMN IF NOT EXISTS catalogue_entry_id integer
    REFERENCES master_catalogue_entries (id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS base_list_cost_price double precision,
  ADD COLUMN IF NOT EXISTS base_list_retail_price double precision,
  ADD COLUMN IF NOT EXISTS locked_over_plan boolean NOT NULL DEFAULT false;

CREATE INDEX IF NOT EXISTS idx_products_catalogue_entry_id
  ON products (catalogue_entry_id)
  WHERE catalogue_entry_id IS NOT NULL;

-- Lookups hide locked products; only the (few) locked rows are indexed.
CREATE INDEX IF NOT EXISTS idx_products_locked_over_plan
  ON products (organization_id)
  WHERE locked_over_plan;

-- Organizations: the supplier and target margin chosen at adoption. Cost is
-- round(retail * (1 - margin / 100), 2); the margin is a whole percent, 0 to 90.
ALTER TABLE organizations
  ADD COLUMN IF NOT EXISTS base_list_supplier text
    CHECK (base_list_supplier IN ('API', 'SIGMA', 'CH2')),
  ADD COLUMN IF NOT EXISTS base_list_margin_pct smallint
    CHECK (base_list_margin_pct BETWEEN 0 AND 90),
  ADD COLUMN IF NOT EXISTS base_list_adopted_at timestamp(3);
