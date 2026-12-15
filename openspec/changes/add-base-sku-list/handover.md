# Handover: add-base-sku-list

Updated: 2026-12-15 · main at 356f48c2

## State

Done and merged: 1.1 (migration `0021`, #844), 1.2 (applied to production, #848), 2.1 (seeder, #847), 3.1 (adopt routes, #849), 3.3 (alternate-barcode enrichment, #851), 3.2 (first-run chooser on the dashboard, #859), 3.4 (products page, #860). Task 4.1 (top-up) is built on branch `feature/factory-add-base-sku-list-4.1` and awaits the owner's merge.

4.1 adds `POST /api/base-list/top-up` (`handleTopUpBaseList` in `workers/src/index-minimal.ts`). It shares `runBaseListAdoption` with adopt and reuses `adoptBaseList`, so no new SQL: a store with a recorded supplier uses it and its recorded margin (the body is ignored); a store with none must send `supplier` (and optionally `marginPct`), which are then recorded. Over-plan is refused with 402. Frontend: `frontend/src/components/BaseListTopUp.tsx` (reads `/base-list/status`, shows a supplier picker only when none is recorded, button "Add more from the base list", reloads the list) sits at the top of `ProductsPage`.

3.4 added `frontend/src/pages/ProductsPage.tsx` (lists `GET /api/products?limit=100`; an "Estimated" badge shows while `costPrice` equals `baseListCostPrice`; an inline "Edit cost" calls `PUT /api/products/:id` with `{ costPrice }` and drops the badge locally). Route `/products` (admin routes block in `App.tsx`), nav link "Products" in `AppNav.tsx` (admin manage list), and a "View products" link in the chooser's done state. Worker: `findProducts` in `workers/src/database.ts` now returns `baseListCostPrice` (both the search and plain query); tests in `database.tenant-isolation.pglite.node.test.ts`. The list shows the first 100 products only (no paging or search yet).

## Next

Task 4.2 (price sync route, banner on the products page; put it beside `BaseListTopUp`), then 5.1 and 6.1.

## Open PRs

- Task 4.1 PR: opened with this handover; check state with `node pr-feedback.js <n>`.

## Waiting on the user

- Merge of the task 4.1 PR.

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
- Frontend type check is `npm run type-check --prefix frontend`.
