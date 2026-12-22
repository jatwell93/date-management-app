# Tasks: Base SKU list for new stores

Tasks are tracer-bullet slices: each lands its own tests and docs and leaves the app working. Tasks marked `(owner)` need a protected path, production access, a vendor console or data only the owner has; an edit to a protected path goes on its own pull request from the default branch, never on the factory's. Run `npm run test:db`, `npm run test:operations` and `(cd workers && npm run typecheck)` for the packages a task touches. Every new tenant-data query gets a tenant-isolation test (seed a second organization's rows and assert they never appear), mutation-verified by removing the `organization_id` predicate.

Task numbers are stable ids that the tickets and blocking links refer to. The file order is the build order, because the factory takes the first unchecked task and stops at an `(owner)` task. Owner tasks therefore sit only where they block later work (1.2), or last. A Worker change that reads a new column waits behind 1.2, because the Worker deploys on merge.

## Schema

- [x] 1.1 (owner) Migration `0021_add_base_sku_list` (`.up.sql` and `.down.sql`) (#816): adds `master_catalogue_entries.base_tier` (smallint, CHECK 1-3, partial index on active listed rows) and `alt_barcodes` (`text[] NOT NULL DEFAULT '{}'`, GIN index), `products.catalogue_entry_id` (FK, `ON DELETE SET NULL`), `base_list_cost_price`, `base_list_retail_price` and `locked_over_plan`, and `organizations.base_list_supplier` (CHECK `API`/`SIGMA`/`CH2`), `base_list_margin_pct` (smallint, CHECK 0-90) and `base_list_adopted_at`. No cost column on the catalogue: cost is estimated per store. `products.retail_price` already exists from `0003` and is neither added nor dropped. Update `manifest.json`, `catalog-fingerprint.json`, the prod-schema artifact, the three id lists and the pglite harness schema. This is on `database/migrations/**`, so it goes on its own PR from the default branch.
      Demo: the migration applies and rolls back cleanly on a scratch database.
      Acceptance: `npm run test:migrations` and `npm run test:db` pass; a pglite test shows the down migration restores the prior columns and leaves `retail_price` intact.

## The seeder

- [x] 2.1 Seeder reads the owner's workbooks (#818): extend `src/operations/master-catalogue-seed.ts`, its CLI and tests to read the owner's format as it is (design decision 2): several workbook paths in one run, first sheet only, layout chosen by a `Department Description` header. Map `Item Description`, `Department Description`, `Category Description`, `Price` (RRP), `Brand` and the three PDE columns; derive `base_tier` from the `500-list`/`5000-list` flags (a missing column reads as 0). Zero-pad numeric API codes shorter than 6 digits, treat a `0` supplier code as missing, parse `Aliases` as a tuple of strings without `eval`, and pick the primary barcode (first 13-digit, else 12/14/8-digit) with the rest in `alt_barcodes`. Refuse on a barcode shared by two rows and on any tier cap breach (Free 500, Free+Starter 5,000, listed 50,000). Warn with row numbers on a row with no barcode (skipped) or no price (stored, not listed). Retiring an entry clears its tier. The dry run prints per-tier counts. Add small synthetic fixtures only (never real data: the repo is public) and document the format and the quarterly refresh in `docs/csv-upload-format.md` or a sibling doc.
      Blocked by: 1.1.
      Demo: a dry run on a synthetic owner-format fixture prints added, changed and retired counts plus per-tier counts and the gap warnings, and a legacy workbook still publishes unchanged.
      Acceptance: `npm run test:operations` passes with cases for tier derivation, a Starter cap breach, a shared barcode, a padded API code, a `0` Sigma code, alias parsing and primary choice, the no-barcode and no-price warnings, retirement clearing tier, the legacy layout and the blank guard.

## Production schema (owner, gates every Worker task)

- [x] 1.2 (owner) Apply `0021` to production following `docs/migrations-deploy-runbook.md`, before any Worker task merges (#817): the Worker auto-deploys on merge to the default branch and its new routes read these columns.
      Blocked by: 1.1.
      Demo: the production schema shows the new columns and `0021` is recorded as applied.
      Acceptance: the runbook's post-apply verification passes and the migrations canary stays green.

## Adopt the base list

- [x] 3.1 A store adopts the base list (#820): Worker routes `POST /api/base-list/adopt` and `GET /api/base-list/status`, admin and manager only, with the organization and tier from the session. The request takes a supplier and a target margin (whole percent 0 to 90, default 35); cost is `round(rrp * (1 - margin/100), 2)` and the margin is recorded on the organization. One set-based `INSERT ... SELECT` ordered by tier then id, excluding entries whose primary or alternate barcode or chosen SKU the store already holds, with brand creation (`source = 'REFERENCE'`) and linking, skip and limit counts, an idempotent re-run, refusal when the supplier differs from the recorded one, and refusal when over plan. Route wiring in `workers/src/index-minimal.ts`; shared types in `shared/`.
      Blocked by: 1.2.
      Demo: against a seeded test database, a Free org adopts with Sigma at the default margin and gets only the Free rows that have a Sigma code, each with cost at 65% of RRP, with the skipped counts reported.
      Acceptance: pglite tests (`npm run test:db`) cover the tier cut-off, the margin maths and out-of-range refusal, missing-supplier skip, limit reached at 480 existing, barcode (including an alternate barcode) and SKU conflict with an own product, idempotent re-run, team-member refusal, payload organization ignored, and tenant isolation (mutation-verified); `(cd workers && npm run typecheck)` passes.
- [x] 3.3 Enrichment matches alternate barcodes (#846): after the primary-barcode lookup misses, Worker enrichment looks for `alt_barcodes @> ARRAY[$1]::text[]` among active entries (design decision 4; the brand-supplier-mapping delta). Retired entries stay excluded. Split from the seeder task because the Worker deploys on merge and reads the new column, so it waits for `0021` in production.
      Blocked by: 1.2.
      Demo: an uploaded product whose barcode is only an alternate barcode of an active entry is enriched with that entry's brand and suggested supplier.
      Acceptance: a Worker test shows an alternate barcode matching an active entry and a retired entry not matching, primary-barcode and wholesaler-SKU matching are unchanged, and `npm run test:db` and `(cd workers && npm run typecheck)` pass.
- [x] 3.2 First-run choice UI (#821): a chooser component on the dashboard, shown to an admin with zero products: "Use the base list" or "Upload my own". The base-list path has a supplier picker (API, Sigma, CH2), a target-margin field (default 35%) explaining that costs are estimates the store can edit, and a pre-import summary, then calls adopt. The upload path routes to the existing `/csv-upload` page. The frontend has no products page today, so the "estimated" cost marker and the products-page entry point are not part of this task; 3.4 adds them.
      Blocked by: 3.1.
      Demo: a new organization with no products sees the chooser on the dashboard, chooses the base list and the adopt call succeeds; choosing upload opens the existing flow.
      Acceptance: `npm run test:frontend:diff` passes with component tests for both branches and the error and over-plan states; `npm run lint` is clean.
- [x] 3.4 Products page (#857): a `/products` route and nav link listing products from `GET /api/products`, with an "estimated" marker on cost until the store edits it (`cost_price = base_list_cost_price`). The Worker list response may not return `base_list_cost_price` yet; if so, add it here with a Worker test. The page is the home for the base-list actions that 4.1 and 4.2 add, and the chooser from 3.2 links to it after adopt.
      Blocked by: 3.2.
      Demo: after adopting the base list, the products page lists the imported products with estimated costs, and editing a cost removes its marker.
      Acceptance: `npm run test:frontend:diff` passes with component tests for the list, the estimated marker and its removal after an edit, and the empty state; if the Worker changes, a Worker test shows `base_list_cost_price` in the list response plus tenant isolation (mutation-verified), and `npm run test:db` and `(cd workers && npm run typecheck)` pass; `npm run lint` is clean.

## Grow and refresh

- [x] 4.1 Top-up after an upgrade (#822): Worker route `POST /api/base-list/top-up` and a button on the products page from 3.4. It uses the recorded supplier and margin, works for stores that began with their own list, and records the supplier and margin when none is set.
      Blocked by: 3.1, 3.4.
      Demo: upgrading a Free store to Starter and topping up adds the Starter rows and leaves the Free products unchanged.
      Acceptance: pglite tests cover the upgrade top-up, an own-list store topping up, a refusal while over plan, and tenant isolation (mutation-verified); `npm run test:frontend:diff` passes for the button.
- [x] 4.2 Price sync (#823): Worker route `POST /api/base-list/sync`, "new prices available" in `status`, and a banner on the products page from 3.4 with a result summary. Only untouched products change, judged against the imported snapshot: retail follows the new RRP and cost is re-estimated at the organization's margin. An optional new margin in the request updates the recorded margin first. Edited and retired products are counted and left alone.
      Blocked by: 3.1, 3.4.
      Demo: after a seeder refresh that raises one RRP, the banner reports one change, sync updates an untouched product's retail and estimated cost and skips an edited one.
      Acceptance: pglite tests cover an untouched price following the list, a margin change re-estimating untouched costs, an edited price kept, a retired entry left alone, a refusal while over plan, and tenant isolation (mutation-verified); `npm run test:frontend:diff` passes for the banner.

## Downgrade freeze

- [x] 5.1 Lock reconcile (#824): a function (design decision 5) called from the tier-change path in `workers/src/stripe/stripe-persistence.ts`, after adopt, top-up and sync, and lazily from `GET /api/base-list/status`. Own products are never locked, and locks clear when under the limit.
      Blocked by: 3.1.
      Demo: downgrading a Professional org holding every list product to Free leaves only Free-row products unlocked, with nothing deleted.
      Acceptance: pglite tests cover the lock count and tier-then-id order (Professional rows locked first), own products never locked, upgrade clearing locks, own products alone over the limit, and recovery from a missed webhook through the status read.
- [x] 5.2 Locked products leave lookup (#825): exclude them from product search, barcode lookup for the add-expiry flow and the product list, while existing `inventory_items` still resolve. First enumerate every product read path the add-expiry flow uses and list it in the PR description. Add an over-plan banner that explains the freeze and the options.
      Blocked by: 5.1.
      Demo: a locked product cannot be found when adding an expiry, but its existing expiries are still listed.
      Acceptance: a pglite or handler test per read path (mutation-verified by removing the lock predicate), a test that expiries on locked products stay visible, and a banner component test under `npm run test:frontend:diff`.

## Store-area starter set

- [x] 6.1 Store-area starter set (#826): Worker routes `GET /api/store-areas/department-templates` (departments within the tier allowance, with counts) and `POST /api/store-areas/from-templates` (creates top-level departments, trims names, rejects blank and over-long names, skips case-insensitive duplicates, returns created and skipped lists), plus an editable checklist dialog on the store-areas page. Admin and manager only.
      Blocked by: 1.2.
      Demo: renaming "Cold and flu" and confirming creates it as a department, a bay is then added with the existing bay form, and confirming again skips it.
      Acceptance: pglite tests cover the tier-scoped list, duplicate skipping ignoring case and whitespace, a repeated confirm being a no-op, team-member refusal, and tenant isolation (mutation-verified), with `parent_id` NULL on every created row; `npm run test:frontend:diff` passes for rename, untick, add and skipped-name reporting.

## Docs, owner data, rehearsal and launch

- [x] 7.1 Owner runbook (#827): document the quarterly refresh (sheet edit, dry run, reading the diff, live run, the production-confirmation guard) in `docs/`, linked from the sheet-format doc.
      Blocked by: 2.1, 3.2.
      Demo: the documented commands run as written against the sample workbook on a scratch database.
      Acceptance: a reviewer follows the runbook end to end without a gap; `npm run lint` is clean.
- [x] 2.2 (owner) Ready the real workbooks (#819): in the fos and ethicals workbooks kept in the git-ignored `supplier-doc-examples/`, add a `5000-list` column of 1s to the ethicals workbook. Trim Free plus Starter to 5,000 or fewer (5,108 today, counting every 500-list row as Starter). Resolve the 8 barcodes shared between rows. Fill what you can of the gaps: 387 missing prices, 89 missing brands, 8 missing departments, 103 missing categories and 87 rows with no barcode. Delete the stale `Sheet2`. Only the owner has this data.
      Blocked by: 2.1.
      Demo: a dry run of both workbooks against a scratch database reports no errors, and the remaining warnings are ones you accept.
      Acceptance: the dry run shows Free ≤ 500 and Free + Starter ≤ 5,000, with no shared-barcode error.
- [ ] 7.2 (owner) Store-staff user doc with screenshots (#828): the first-run choice, supplier picker, over-plan banner and store-area starter set, written and captured by the owner.
      Blocked by: 3.2, 3.4, 6.1.
      Demo: the doc shows each screen as shipped.
      Acceptance: the owner confirms the screenshots match the live app.
- [x] 7.3 (owner) Scratch-Neon rehearsal plus a Stripe test-mode downgrade check (#829): publish the real workbooks (sample rows get no tier, so no store is offered them), adopt on Free, upgrade and top up, downgrade through Stripe test mode and watch the freeze, sync after a refresh, and create areas. Attach the run log to the PR.
      Blocked by: 2.1, 3.2, 3.4, 4.1, 4.2, 5.2, 6.1.
      Demo: the full journey runs with no manual database edits.
      Acceptance: `npm run test:migrations`, `npm run test:db`, `npm run test:operations`, `(cd workers && npm run typecheck)` and `npm run lint` pass, and the Stripe webhook triggers the lock reconcile. The owner accepted the run log as evidence on 2026-12-19, although status loading also reconciles, so the webhook was not isolated.
- [ ] 7.4 (owner) Publish the real sheet to production Neon (#830): dry run, read the diff, then a live run under the production-confirmation guard.
      Blocked by: 1.2, 2.2, 7.3.
      Demo: the production catalogue holds the tiered list and `status` reports the expected tier allowances.
      Acceptance: a new Free test organization adopts the list and gets exactly the Free rows for its supplier, and no other production data changes. The first live run retires the legacy sample entries; confirm it past the retirement threshold deliberately.
