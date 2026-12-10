-- Recovery (manual-only, destructive, complete) for migration 0021.
--
-- Drops everything 0021 added and nothing else: `products.retail_price`
-- (migration 0003) is deliberately left alone. "Destructive" in the sense every
-- down migration here is: the base-list provenance, lock flags, chosen supplier
-- and margin are lost. Products created by adoption remain as ordinary products,
-- and their prices are untouched.
DROP INDEX IF EXISTS idx_products_locked_over_plan;
DROP INDEX IF EXISTS idx_products_catalogue_entry_id;

ALTER TABLE organizations
  DROP COLUMN IF EXISTS base_list_adopted_at,
  DROP COLUMN IF EXISTS base_list_margin_pct,
  DROP COLUMN IF EXISTS base_list_supplier;

ALTER TABLE products
  DROP COLUMN IF EXISTS locked_over_plan,
  DROP COLUMN IF EXISTS base_list_retail_price,
  DROP COLUMN IF EXISTS base_list_cost_price,
  DROP COLUMN IF EXISTS catalogue_entry_id;

DROP INDEX IF EXISTS idx_master_catalogue_entries_alt_barcodes;
DROP INDEX IF EXISTS idx_master_catalogue_entries_base_tier;

ALTER TABLE master_catalogue_entries
  DROP COLUMN IF EXISTS alt_barcodes,
  DROP COLUMN IF EXISTS base_tier;
