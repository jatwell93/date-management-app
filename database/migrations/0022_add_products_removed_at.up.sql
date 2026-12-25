-- Migration 0022: removing a product (issue #873).
--
-- A product with sales or write-off history cannot be deleted: item_transactions
-- and expired_item_transactions hold its inventory items with ON DELETE
-- RESTRICT, and the loss reports and credit claims read through them. Removing a
-- product therefore archives it. A non-null `removed_at` hides the row from
-- lists, scanning and plan counts while history keeps joining to it. The row
-- still holds its barcode and SKU, so a base list top-up does not add it back;
-- creating or importing that barcode or SKU again restores it.
--
-- Idempotent on replay (`IF NOT EXISTS`). Existing rows stay live: no backfill.
ALTER TABLE products
  ADD COLUMN IF NOT EXISTS removed_at timestamp(3);
