# Design

## Context

See `proposal.md` for motivation. Current state that shapes the approach:

- `master_catalogue_entries` (migration `0006`, `retired_at` from `0009`) is global, keyed by unique `barcode`. It has `api_sku`, `sigma_sku`, `ch2_sku`, `category`, `sub_category`, `rrp` and `metro_price`. `src/operations/master-catalogue-seed.ts` upserts it from a workbook (`npm run seed:master-catalogue`). It reads headers by exact name: `API PDE`, `Sigma PDE`, `CH2 PDE`, `Category`, `Sub-Category`, `RRP $`, `Metro $`. It retires rows the sheet drops, refuses runs over a retire or blank threshold, supports `dryRun`, and logs a `catalogue_seed_runs` row.
- `products` has `organization_id`, `barcode`, `sku` (NOT NULL), `name` and `cost_price` (NOT NULL). It has unique indexes on `(organization_id, sku)` and `(organization_id, barcode)`. It also has a nullable `retail_price` (migration `0003`, used by the markdown matrix); this change reuses it and neither adds nor drops it.
- SKU caps are enforced by counting live rows (`workers/src/utils/usage-limits.ts`, `LAUNCH_TIER_LIMITS`: 500 / 5,000 / 50,000 / 250,000). A usage counter was tried and abandoned because it failed open. This design follows the counting rule.
- `store_areas` is a two-level hierarchy: `parent_id` NULL is a department, set is a bay. Inventory references the bay. The unique index on `(organization_id, name, sub_department)` does not stop duplicates when `sub_department` is NULL (known gap), so duplicate handling must be explicit.
- Only `workers/src/index-minimal.ts` is deployed. Uploads are limited to admin and manager. Organization identity comes from the authenticated `users` row.

**The owner's real workbooks** (profiled 2026-12-09, kept in the git-ignored `supplier-doc-examples/` because the repo is public):

- **Files:** `fos_...xlsx` (4,382 rows) and `ethicals_...xlsx` (1,944 rows).
- **Headers:** `API PDE`, `Sigma PDE`, `CH2 PDE`, `Item Description`, `Department Description`, `Category Description`, `Brand`, `Price`, `Aliases`, and in the fos file `500-list` and `5000-list` (0/1).
- **What the data looks like:**
  - `Price` is the RRP; it equals the old sample's `RRP $` on all 497 matched rows. There is no cost.
  - `Aliases` is a Python-style tuple of strings holding the API code plus barcodes (13-, 14-, 12- and 8-digit codes).
  - Excel stripped leading zeros from 2,392 API codes.
  - A Sigma code of `0` means missing.

## Goals / Non-Goals

**Goals:**

- Stores prefill a tier-sized catalogue in one request, safely and repeatably.
- The owner refreshes prices every quarter by editing their own workbooks, with the existing safety rails.
- No tier change can leave a free store using a 50,000-SKU catalogue, and none deletes data.

**Non-Goals:**

- A Worker upload endpoint or any owner UI. The CLI is the owner's tool.
- Real supplier cost prices. The list does not carry them, and they vary more by store than RRP does.
- Price history, per-store price lists, or automatic price pushes.
- Linking products to store areas. Products have no area link today, and this change does not add one.

## Decisions

### 1. Extend the master catalogue with a tier level, not three lists and not a rank

Add `base_tier smallint` (NULL means not in the base list; CHECK in 1 Free, 2 Starter, 3 Professional) to `master_catalogue_entries`. A store's allowance is `base_tier <= tierLevel(org)`, computed on the server. Free is therefore always a subset of Starter, and Starter of Professional.

The tier comes straight from the owner's 0/1 flags:

- `500-list = 1` gives 1.
- Otherwise `5000-list = 1` gives 2.
- Otherwise the row gets 3.

A missing flag column reads as 0, so the ethicals workbook needs a `5000-list` column of 1s (owner task 2.2). Ordering inside a tier is by entry `id`, which is stable across refreshes because upserts keep ids.

_Rejected:_

- A numeric rank. The owner thinks in tiers, a rank is 6,000 numbers to keep unique, and a converter would silently cut overflow.
- Three tier tables or CSVs, which would drift.

### 2. The seeder reads the owner's workbooks as they are

The seeder picks the layout by the presence of a `Department Description` header. Legacy workbooks keep working.

| Owner header                        | Stored in                                  |
| ----------------------------------- | ------------------------------------------ |
| `Item Description`                  | `description`                              |
| `Department Description`            | `category`                                 |
| `Category Description`              | `sub_category`                             |
| `Price`                             | `rrp`                                      |
| `Brand`                             | `brand_name`                               |
| `API PDE` / `Sigma PDE` / `CH2 PDE` | `api_sku` / `sigma_sku` / `ch2_sku`        |
| `Aliases`                           | primary `barcode` + `alt_barcodes` (below) |
| `500-list`, `5000-list`             | `base_tier`                                |

DB columns are not renamed, which leaves enrichment untouched. The CLI accepts several workbook paths in one run and reads each workbook's first sheet only. The fos file's stale `Sheet2` (an old sample whose barcodes Excel corrupted to scientific notation) is never read.

**Normalisation:**

- A numeric API code shorter than 6 digits is zero-padded to 6. This matches the old sample's `017596` style; the 7-digit codes are left alone.
- A supplier code of `0` or blank is NULL.
- `Aliases` is parsed as a tuple of strings, never `eval`ed. Every token of 8 or 12 to 14 digits that is not one of the row's supplier codes is a barcode.
- The primary barcode is the first 13-digit token, else the first 12-, 14- or 8-digit token. The rest go to `alt_barcodes text[]`.

**Validation:**

- A barcode, primary or alternate, on two rows across all workbooks is an error that refuses the publish. Eight exist today.
- Tier caps (Free ≤ 500, Free + Starter ≤ 5,000, listed ≤ 50,000) are checked before any write. Today Starter is 5,108, so 108 rows must be trimmed.
- A row with no barcode (87 today) is skipped. A row with no price (387 today) is stored with `base_tier` NULL. Both are reported with row numbers, as warnings.
- Retiring an entry clears its `base_tier`. Listed fields join the blank-value guard and the dry-run diff, which also prints per-tier counts.

_Rejected:_ asking the owner to reshape the workbooks. The seeder is not built yet, so it costs nothing to read the format the owner already maintains.

### 3. Cost is estimated from a store margin at import time

The catalogue stores no cost. On adoption the store chooses a target gross margin, a whole percentage from 0 to 90 with a default of 35. Each product gets `cost_price = round(rrp * (1 - margin/100), 2)`. `organizations.base_list_margin_pct` records the margin. Top-up uses the recorded margin, and sync may take a new one (decision 5).

A cost is shown as estimated while `cost_price = base_list_cost_price` for a product with a `catalogue_entry_id`. This is derived, so there is no flag column to maintain.

Rows without a price never reach the allowance, so `cost_price NOT NULL` always holds.

_Rejected:_

- A fixed global percentage (stores differ).
- A markup option beside margin (two inputs that mean nearly the same thing confuse more than they help; margin is the pharmacy convention).
- Making `cost_price` nullable (touches markdown and credit-claim maths everywhere).

### 4. Adoption is one set-based SQL statement, not a row loop

Adoption and top-up run as a single `INSERT INTO products ... SELECT ... FROM master_catalogue_entries` in the Worker.

- **Filters:** `retired_at IS NULL`, `base_tier IS NOT NULL`, `base_tier <= tierLevel`, and the chosen supplier's SKU `IS NOT NULL`.
- **Exclusions:** entries whose primary or alternate barcodes, or chosen SKU, the organization already holds. The alternate check uses `alt_barcodes && <the org's barcodes as text[]>` (GIN-indexable), not `= ANY`.
- **Order and cap:** `base_tier, id`, with `LIMIT` set to the limit minus the live product count. `ON CONFLICT DO NOTHING` covers both unique indexes.
- **Product values:** barcode is the primary barcode, SKU is the supplier code, retail is `rrp`, and cost is estimated (decision 3).

Nothing is streamed through the Worker, so there are no 50,000-row CPU or subrequest problems, and the statement is idempotent.

**Brands:** the same request first inserts the org's missing brands from the selected entries' `brand_name`, with `source = 'REFERENCE'` (the catalogue-derived value allowed by the `brands` check constraint from `0006`). It then links `products.brand_id` and creates no tenant Supplier.

**Skipped counts** come from a second COUNT: allowed rows lacking the chosen supplier SKU, and allowed rows not imported because the limit was reached.

**Provenance:** each imported product records `catalogue_entry_id` (FK, `ON DELETE SET NULL`) and the imported `base_list_cost_price` and `base_list_retail_price`. Own uploads leave these NULL.

The organization row records `base_list_supplier` (CHECK in `API`, `SIGMA`, `CH2`), `base_list_margin_pct` and `base_list_adopted_at`. Re-running with a different supplier is refused.

**Enrichment** gains alternate-barcode matching. After the primary-barcode lookup misses, it looks for `alt_barcodes @> ARRAY[$1]::text[]` among active entries. Containment is used deliberately: the default GIN array operator class serves `@>` and `&&`, not a scalar `= ANY(...)`, which would scan the catalogue.

### 5. Price sync compares against the imported snapshot

A product is "untouched" when `cost_price IS NOT DISTINCT FROM base_list_cost_price` and `retail_price IS NOT DISTINCT FROM base_list_retail_price`.

Sync is one `UPDATE ... FROM master_catalogue_entries` over untouched, linked, active-entry, unlocked products. It sets retail to the new `rrp`, sets cost to the re-estimate at the org's margin, and updates both snapshots. An optional margin in the request first updates `base_list_margin_pct`, so untouched costs follow a margin change too. Edited products are counted as skipped. A product whose entry is retired is left alone and counted as retired.

"New prices available" is the count of linked untouched products whose entry `rrp` differs from `base_list_retail_price`.

_Rejected:_

- Auto-overwrite (surprising for the store).
- A `price_edited` flag (every write path must maintain it, which is the counter failure again).

### 6. Freeze: derived lock, reconciled on tier change

`products.locked_over_plan boolean NOT NULL DEFAULT false`. A reconcile function runs in one transaction. It computes `excess = liveProducts - tierLimit`. If `excess <= 0` it clears all locks. Otherwise it locks the `excess` linked products ordered by entry `base_tier DESC, id DESC` (Professional rows first) and clears the rest. Own products are never candidates.

It is called:

- from the tier-change path (the Stripe persistence step that already writes new limits),
- after any adopt, top-up or sync (a no-op when under limit),
- lazily when the base-list status endpoint is read, as a safety net for missed webhooks.

If own products alone exceed the limit, nothing more can be locked. The org stays over plan, the growth actions stay blocked, and the UI says so.

Locked products are excluded from product search, barcode lookup used by the add-expiry flow, and the product list. Existing `inventory_items` joins are not filtered, so expiries on locked products stay visible.

_Rejected:_

- Filtering by tier at read time. An owner moving a row between tiers would silently lock or unlock products.
- Blocking the downgrade.

### 7. Store-area templates

`GET /api/store-areas/department-templates` returns `SELECT category, count(*) FROM master_catalogue_entries WHERE retired_at IS NULL AND base_tier <= :tierLevel AND category IS NOT NULL GROUP BY category`.

`POST` accepts `{ names: string[] }` and inserts departments (`parent_id` NULL) with `INSERT ... SELECT ... WHERE NOT EXISTS`. It compares `lower(trim(name))` among that org's departments, trims names, caps their length, rejects blanks, and returns created and skipped lists. Admin and manager only, and there is no new table.

Concurrency: two simultaneous confirms could create a duplicate department, which the store can delete. A partial unique index is a recorded follow-up.

### 8. First-run choice lives in the app, not in Clerk signup

The choice appears for an admin whose organization has zero products: "Use the base list" or "Upload my own". The base-list path shows a supplier picker (API, Sigma, CH2), a margin field (default 35%) with a note that costs are estimates, and a summary of what will be imported. The upload path routes to the existing upload page. The chooser lives on the dashboard because the frontend has no products page yet; task 3.4 adds one, and the top-up button and sync banner (4.1, 4.2) live there.

### 9. Operator workflow stays a CLI

The quarterly flow is:

1. Edit the workbooks.
2. Run `npm run seed:master-catalogue -- <fos.xlsx> <ethicals.xlsx> --dry-run`.
3. Read the diff and the warnings.
4. Run it live against Neon with the existing production confirmation guard.

The workbooks stay in git-ignored `supplier-doc-examples/` and are never committed while the repo is public. Test fixtures are small synthetic workbooks, never extracts of the real data.

## Risks / Trade-offs

- **[Estimated costs mislead credit claims or markdowns]** → Costs are labelled estimated until edited, and the margin is the store's own choice. The default margin is applied to the shelf price as given, GST included where it applies. A store with mostly GST-able lines may want a higher margin, and the first-run copy says so.
- **[Real data leaks through the public repo]** → The workbooks live only in the ignored folder. Fixtures are synthetic. The runbook says so.
- **[Bad retail data published to all new stores]** → The dry-run diff, the blank guard, tier-count output and row-level warnings all apply.
- **[Missed tier-change webhook leaves locks stale]** → The lazy reconcile on status read and the post-action reconcile cover this.
- **[Trial stores import more than Free allows, then fall to Free]** → This is exactly the freeze case.
- **[Locked-product filtering misses a read path]** → A task enumerates every product read the add-expiry flow uses, with a test per path.
- **[Supplier SKU collisions between entries]** (4 API codes repeat across the workbooks today) → `ON CONFLICT DO NOTHING` keeps the lower-tier, lower-id entry, and the skipped count reports the rest.
- **[First live publish retires the legacy sample entries]** → The retirement threshold refuses it until confirmed, which is the intended behaviour. The runbook calls it out.

## Migration Plan

One additive migration `0021_add_base_sku_list` (`.up.sql` and `.down.sql`):

- `master_catalogue_entries`: `base_tier smallint` (CHECK 1-3) and `alt_barcodes text[] NOT NULL DEFAULT '{}'`. Add a partial index on `base_tier WHERE retired_at IS NULL AND base_tier IS NOT NULL` and a GIN index on `alt_barcodes`.
- `products`: `catalogue_entry_id` (FK, `ON DELETE SET NULL`, indexed), `base_list_cost_price`, `base_list_retail_price`, and `locked_over_plan boolean NOT NULL DEFAULT false` with an index on `(organization_id, locked_over_plan)`.
- `organizations`: `base_list_supplier` (CHECK), `base_list_margin_pct smallint` (CHECK 0-90) and `base_list_adopted_at`.
- No existing row changes, so deploy needs no data backfill.

Rollout steps:

- Update `database/migrations/manifest.json`, `catalog-fingerprint.json`, the prod-schema artifact, the three id lists and the pglite harness schema. `npm run test:migrations` must pass.
- Apply `0021` to production before any Worker task merges.
- Dry-run the owner's workbooks, then publish live under the production guard.

Rollback: the down migration drops the added columns and indexes. Products created by adoption remain as ordinary products because the source columns are nullable.

## Open Questions

- Should the department-template button also be hidden for stores that already have many departments? This is a UI nicety and can be decided during implementation.
