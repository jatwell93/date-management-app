# Handover: add-base-sku-list

Updated: 2026-12-15 · main at ac831797

## State

Done and merged: 1.1 (migration `0021`, #844), 1.2 (applied to production, #848), 2.1 (seeder, #847), 3.1 (adopt routes, #849), 3.3 (alternate-barcode enrichment, #851). Task 3.2 (first-run chooser on the dashboard) is built on branch `feature/factory-add-base-sku-list-3.2` and awaits the owner's merge.

3.2 adds `frontend/src/components/BaseListChooser.tsx` (supplier picker, margin field defaulting to 35, pre-import summary from `GET /api/base-list/status`, adopt call, over-plan and error states; "Upload my own" links to `/csv-upload`). `DashboardPage` takes a new `role` prop (passed from `App.tsx`) and shows the chooser to an admin when `totalProducts` is 0; after adopt it reloads the stats. A new `@shared/base-list` alias (vite config and tsconfig) gives the frontend the shared types. Tests: `components/__tests__/BaseListChooser.test.tsx`, `pages/__tests__/DashboardPage.base-list.test.tsx`.

## Next

Task 3.4 (products page and estimated-cost marker; it should also link to the products page from the chooser's done state). Then 4.1, 4.2, 5.1 and 6.1.

## Open PRs

- Task 3.2 PR: opened with this handover; check state with `node pr-feedback.js <n>`.

## Waiting on the user

- Merge of the task 3.2 PR.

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
- `StorageQuotaWarning.test.tsx` "returns focus..." failed once and passed on rerun: a flake unrelated to this change.
- Frontend type check is `npm run type-check --prefix frontend`.
