## Why

The over-plan banner tells users to remove products they no longer stock, but no
screen does that (issue #873). A hard delete cannot work for a product with sales
or write-off history: those records hold its expiry entries with `ON DELETE
RESTRICT`.

## What Changes

- Removing a product archives it (`products.removed_at`, migration 0022).
- Removed products leave lists, search, scanning, plan counts and locks; history
  stays in reports and credit claims.
- A base list top-up does not add a removed product back. Creating or importing
  its barcode or SKU restores it.
- The Products page gains **Remove** (with confirmation) and search.
- `DELETE /api/products/:id` is limited to admins and managers, and is refused
  only while the product has open expiry entries.

## Capabilities

### New Capabilities

- `product-removal`: removing a product from a store's catalogue without losing
  its history.

## Impact

`database/migrations/0022_*`, `workers/src` product queries,
`frontend/src/pages/ProductsPage.tsx`, `docs/tier-downgrade-guide.md`.
