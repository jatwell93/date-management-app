# Proposal

## Why

A new store must upload a POS export (FRED, Z-office, ...) before the app shows anything useful. That is the biggest first-run friction. The owner already maintains a global `master_catalogue_entries` table (barcode, wholesaler SKUs, brand, reference prices) for import enrichment. It can double as a ready-made starter catalogue, with retail prices and estimated costs, sized to each subscription tier. A store can then start working on day one and swap in its own list whenever it likes.

## What Changes

- **Base list (operator side).** Extend the master catalogue with a tier level and alternate barcodes. The owner keeps their own workbooks (fos and ethicals) with 0/1 `500-list` and `5000-list` flags: flagged-500 rows are Free, flagged-5000 rows Starter, and every other row Professional. The existing `npm run seed:master-catalogue` seeder learns to read that format as it is. It restores leading zeros the spreadsheet stripped, splits the `Aliases` tuple into a primary barcode and alternates, and refuses a publish that breaks a tier cap. Its dry-run, retire and blank guardrails apply to the quarterly refresh unchanged.
- **Store adoption.** A new store with an empty catalogue can choose "use the base list" or "upload my own". With the base list it picks one supplier: API, Sigma or CH2, with no custom option. The Worker prefills `products` set-based, with no row-by-row transfer. Each product gets the chosen supplier's SKU, the list retail price, a cost estimated from a target margin the store chooses (default 35%), and the brand link. The list carries no real cost, so costs are labelled estimated until the store edits them. Rows without that supplier's SKU are skipped and reported. Rows past the tier's SKU limit are never imported.
- **Top-up and price sync.** An admin or manager can top up from the base list after a tier upgrade. They can also apply the owner's quarterly price refresh on demand. Sync only touches prices the store has not edited. Nothing is ever deleted.
- **Downgrade freeze.** If a store holds more SKUs than its tier allows, nothing is deleted. Base-list products past the allowance are locked and hidden from product lookup and new-expiry entry. Adoption, top-up and sync are blocked until the store is back under its limit. Products the store uploaded or edited itself are never locked.
- **Store-area starter set.** A second, optional setup action on the store-areas page offers the list's departments as an editable checklist (rename, untick, add). Confirming it creates top-level department areas. The store then adds bays with the existing bay feature, for example "Cold and flu" then "Bay one".
- **Retail price on products.** The list's retail price lands in the existing `products.retail_price` column (added in `0003`). This change adds no retail column.

## Capabilities

### New Capabilities

- `base-sku-list`: operator publishing of the tiered list, tier-scoped store adoption with margin-estimated cost, top-up, price sync, and the downgrade freeze.
- `store-area-templates`: seeding top-level store areas from the base list's departments, with edit-before-create and duplicate skipping.

### Modified Capabilities

- `brand-supplier-mapping`: the master catalogue requirement changes. Entries also carry alternate barcodes, which enrichment matches too, and a base-list tier. The owner's `Department Description`/`Category Description` headers map onto the existing `category`/`sub_category` columns.

## Impact

- **Schema** (one migration pair, with manifest, fingerprint and prod schema updates).
  - `master_catalogue_entries`: `base_tier`, `alt_barcodes`.
  - `products`: `catalogue_entry_id`, `base_list_cost_price`, `base_list_retail_price`, `locked_over_plan`.
  - `organizations`: `base_list_supplier`, `base_list_margin_pct`, `base_list_adopted_at`.
- **Operator CLI:** `src/operations/master-catalogue-seed.ts` and `seed-master-catalogue-cli.ts`, plus their tests and the sheet format docs.
- **Worker:** new `/api/base-list/*` and `/api/store-areas/department-templates` handlers in `workers/src/`, a lock-reconcile step on tier change (Stripe persistence path), and lock filters on product lookup.
- **Frontend:** a first-run choice step (base list or own upload, then supplier and margin), a store-areas "start from base list departments" dialog, and an over-plan banner.
- **Tenancy:** every new query derives the organization from auth claims. Each new tenant-data query needs a real-SQL isolation test (`npm run test:db`).
- **Data handling:** the owner's workbooks stay in the git-ignored `supplier-doc-examples/` while the repo is public; test fixtures are synthetic.
- **Out of scope:** real supplier cost prices, a price-history table, a Worker upload endpoint for the owner (CLI only), custom supplier choice, and auto-push of prices to stores.

## Autonomy

```yaml
merge: human
```

Tasks marked `(owner)` need a protected path, production access, a vendor console or data only the owner has. Everything else is built by the factory.
