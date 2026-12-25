-- Recovery (manual-only, destructive, complete) for migration 0022.
--
-- Drops `products.removed_at`. Destructive: every removed product reappears.
ALTER TABLE products
  DROP COLUMN IF EXISTS removed_at;
