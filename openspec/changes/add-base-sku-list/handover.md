# Handover: add-base-sku-list

Updated: 2026-12-19 · main at d4b79c92

## State

Done and merged: 1.1 (migration `0021`, #844), 1.2 (applied to production, #848), 2.1 (seeder, #847), 3.1 (adopt routes, #849), 3.3 (alternate-barcode enrichment, #851), 3.2 (first-run chooser on the dashboard, #859), 3.4 (products page, #860), 4.1 (top-up, #861), 4.2 (price sync, #862), 5.1 (lock reconcile, #863), 5.2 (locked products leave lookup, #865), 6.1 (store-area starter set, #866). 7.1 (owner runbook, #867) is merged and 2.2 (real workbooks) is done.

7.1 adds `docs/base-list-refresh-runbook.md` (edit sheets, scratch dry run, how to read the dry-run JSON, the retirement, blank-value and production-confirmation guards, scratch live run, production live run, checks after) and links it from `docs/base-list-workbook-format.md`. Docs only. It follows `src/operations/seed-master-catalogue-cli.ts` for the flags and environment variables. Not run: the runbook's commands, because the real and sample workbooks are git-ignored and absent here, and there is no scratch database. The owner's rehearsal (7.3) is the test of it.

6.1 adds `GET /api/store-areas/department-templates` and `POST /api/store-areas/from-templates` (`handleGetDepartmentTemplates`, `handleCreateDepartmentsFromTemplates` in `workers/src/index-minimal.ts`), both admin and manager only. SQL is in the new `workers/src/store-area-templates-database.ts` (merged into `Database` like the base-list module); validation and result types are in `shared/domain/store-area-templates.ts` (names trimmed, blank or over 60 characters rejected, 1 to 200 names). The list groups active entries with `base_tier <= tierLevel` by trimmed `category`. The create is one `INSERT ... SELECT` that skips names matching an existing top-level area by `lower(trim(name))` and repeats within the request (first spelling wins), and returns `{ created, skipped }`. Frontend: `frontend/src/components/store-areas/DepartmentStarterSet.tsx` (button and editable checklist dialog: rename, untick, add) sits at the top of `StoreAreaManagementPage`; `useStoreAreaManagement` returns `refreshAfterTemplates`. Added the `@shared/store-area-templates` alias in `frontend/vite.config.ts` and `frontend/tsconfig.json`. The button shows for every role; a team member who opens it sees the 403 message. Tests: `database.store-area-templates.pglite.node.test.ts` (tenant isolation mutation-verified), `store-area-templates-handlers.node.test.ts`, `DepartmentStarterSet.test.tsx`. Gates run and passing: lint, `test:db`, workers typecheck, `test:frontend:diff`, frontend type-check.

5.2 filters `NOT locked_over_plan` in `workers/src/database.ts`: `findProducts` (list and search), `findProductByBarcode`, `findProductBySku`, and `countProducts` only when its new third argument `visibleOnly` is true (`handleGetProducts` passes it; export-excess still counts every product against the plan). `findProductByBarcode` takes `{ includeLocked: true }`, which `handleGetInventoryByBarcode` uses so a locked product's existing expiries still resolve. `findProductById` and `findInventoryItemsByProductId` are unchanged. New `frontend/src/components/OverPlanBanner.tsx` (shown on `ProductsPage` when `status.overPlan`) explains the freeze. Tests: `workers/src/database.locked-products.pglite.node.test.ts`, `OverPlanBanner.test.tsx`. Not changed: `POST /api/inventory-items` does not reject a locked product id, and `POST /api/products` still collides on the barcode of a locked product (unique constraint). The handler test edits (`product-read-create-handlers.test.ts`, `inventory-item-handlers.test.ts`) could not be run here (the runner denied `npm test`); `test:db`, workers typecheck, lint and `test:frontend:diff` passed.

5.1 adds `reconcileBaseListLocks(organizationId, skuLimit)` to `BaseListDatabase` (`reconcileLocks` in `workers/src/base-list-database.ts`): one statement that counts all the organization's products, locks the excess linked products ordered by entry `base_tier DESC NULLS FIRST, id DESC`, and unlocks the rest, writing only rows whose flag changes. Own products (no `catalogue_entry_id`) are never candidates, so when they alone exceed the limit it locks what it can and the store stays over plan. It returns `{ excess, locked }`. Callers: `runBaseListAdoption` (adopt and top-up) and `handleSyncBaseList` after the write, `handleGetBaseListStatus` before reading state (the missed-webhook safety net), and `processSubscriptionEvent` in `workers/src/stripe/subscription-events.ts` after a subscription sync or cancel, through `reconcileBaseListLocksForTier` (reads `subscription_tiers`, derives the effective tier, resolves the limit). `processSubscriptionEvent` gained an optional `env` (passed by the webhook handler and the Stripe reconciliation job); without it the Stripe step is skipped. There is no new test of the Stripe step itself; the SQL and the handler order are covered.

4.2 added `POST /api/base-list/sync` (`handleSyncBaseList` in `workers/src/index-minimal.ts`, SQL in `syncBaseListPrices` in `workers/src/base-list-database.ts`). One statement: an optional `marginPct` is written to the organization in a CTE, then untouched products (cost and retail equal the imported snapshot, entry active and priced, not locked) whose new retail or re-estimated cost differs are updated together with both snapshots. The result is `{ marginPct, updated, skippedEdited, retired }`: edited products with an active entry are skipped, products whose entry is retired are counted and left alone. Over plan is refused with 402; an empty body is fine. `getBaseListState` and `GET /api/base-list/status` now also return `priceUpdatesAvailable` (untouched products whose entry `rrp` differs from `base_list_retail_price`). Frontend: `frontend/src/components/BaseListPriceSync.tsx` is a banner at the top of `ProductsPage` (hidden when the count is 0; optional margin field; shows the result summary and reloads the list). The status hook moved to `frontend/src/hooks/useBaseListStatus.ts`, shared with `BaseListTopUp`.

4.1 added `POST /api/base-list/top-up` (`handleTopUpBaseList` in `workers/src/index-minimal.ts`). It shares `runBaseListAdoption` with adopt and reuses `adoptBaseList`, so no new SQL: a store with a recorded supplier uses it and its recorded margin (the body is ignored); a store with none must send `supplier` (and optionally `marginPct`), which are then recorded. Over-plan is refused with 402. Frontend: `frontend/src/components/BaseListTopUp.tsx` (reads `/base-list/status`, shows a supplier picker only when none is recorded, button "Add more from the base list", reloads the list) sits at the top of `ProductsPage`.

3.4 added `frontend/src/pages/ProductsPage.tsx` (lists `GET /api/products?limit=100`; an "Estimated" badge shows while `costPrice` equals `baseListCostPrice`; an inline "Edit cost" calls `PUT /api/products/:id` with `{ costPrice }` and drops the badge locally). Route `/products` (admin routes block in `App.tsx`), nav link "Products" in `AppNav.tsx` (admin manage list), and a "View products" link in the chooser's done state. Worker: `findProducts` in `workers/src/database.ts` now returns `baseListCostPrice` (both the search and plain query); tests in `database.tenant-isolation.pglite.node.test.ts`. The list shows the first 100 products only (no paging or search yet).

## Next

Task 2.2 is done: the workbooks pass a scratch dry run with 0 errors and 0 warnings (6,257 entries; Free 493, Starter 4,507, Professional 1,257). Free plus Starter is exactly at the 5,000 cap, so a refresh that adds a Free or Starter row must demote another. The dry run showed nothing to retire. 7.3 (scratch rehearsal) is done, with its run log on the PR that ticks it. It found a sign-up bug with version 2 Clerk tokens (#870), and #871, #872 and #873. The owner accepted its evidence; the webhook was not isolated as the trigger of the lock reconcile, because loading base list status also reconciles. Next is 7.4 (publish the filled real workbooks to production); 7.2 is independent. All are owner tasks, and the change is ready to archive once they are ticked.

## Open PRs

- #870 (Clerk token fix), and the tick of task 7.3 opened with this handover.

## Waiting on the user

- Merge of #870 and the task 7.3 tick PR.
- Owner tasks 7.2, 7.4.

## Decisions

- 3.2 scope (owner, tracking issue #815): the chooser lives on the dashboard for an admin with zero products; the estimated marker and products-page entry point moved to new task 3.4 (#857), which 4.1 and 4.2 now depend on.

## Learnings

- `package.json` is a protected path, and `test:operations` lists test files by name, so new operations tests must go into the existing test files (`src/operations/master-catalogue-seed.test.ts`).
- Owner-layout parsing lives in `src/operations/master-catalogue-owner-format.ts`; row reading and cross-workbook barcode and tier-cap checks are in `src/operations/master-catalogue-seed.ts` (`normalizeMasterCatalogueSheets`).
- The target lib has no `String.prototype.replaceAll`; use a global regex.
- Format and refresh doc: `docs/base-list-workbook-format.md`. Task 7.1 will add the owner runbook and link it from there.
- Worker DB code for this change is its own module, `workers/src/base-list-database.ts`. Top-up (4.1), sync (4.2) and lock reconcile (5.1) should extend it, reusing `readBaseListState`.
- Adoption is one `INSERT ... SELECT` CTE; brands are created and linked in two follow-up statements (`linkBaseListBrands`). The supplier is claimed first by a guarded `UPDATE organizations`.
- Handler and pglite tests for Worker code are `*.node.test.ts` (run by `npm run test:db`).
- Frontend lint caps complexity at 8 per function: split components into small sub-components and a hook (see `BaseListChooser.tsx`). Frontend shared imports need an `@shared/*` alias in both `frontend/vite.config.ts` and `frontend/tsconfig.json` (`paths` and `include`).
- The `react-hooks/set-state-in-effect` lint rule flags a `load()` helper called from an effect; define the async loader inside the effect with a `cancelled` flag (see `ProductsPage.tsx`, `DashboardPage.tsx`).
- Postgres `numeric` columns can reach the frontend as strings; compare with `Number(...)` (`isEstimatedCost`).
- `StorageQuotaWarning.test.tsx` "returns focus..." failed once and passed on rerun: a flake unrelated to this change.
- Sync and the "new prices" count compare floats with `IS NOT DISTINCT FROM` against the snapshot columns; the re-estimate uses the same `ROUND(rrp::numeric * (100 - m) / 100, 2)::float8` expression as adoption, so an untouched product on an unchanged price and margin is a no-op.
- Frontend type check is `npm run type-check --prefix frontend`.
