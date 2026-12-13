# Handover: add-base-sku-list

Updated: 2026-12-12 · main at 510fc1da

## State

Done and merged: 1.1 (migration `0021`, #844), 1.2 (applied to production, #848), 2.1 (seeder reads the owner's workbooks, #847). Task 3.1 (adopt routes) is built on branch `feature/factory-add-base-sku-list-3.1` and awaits the owner's merge. It adds `POST /api/base-list/adopt` and `GET /api/base-list/status`, the SQL in `workers/src/base-list-database.ts`, and the request rules in `shared/domain/base-list.ts`.

## Next

Task 3.3 (alternate-barcode enrichment) or 3.2 (first-run UI). Both are unblocked once 3.1 is merged (3.2 needs 3.1 on `main`; 3.3 needs only 1.2). 4.1, 4.2 and 5.1 also wait on 3.1.

## Open PRs

- Task 3.1 PR: opened with this handover; check state with `node pr-feedback.js <n>`.

## Waiting on the user

- Merge of the task 3.1 PR.

## Learnings

- `package.json` is a protected path, and `test:operations` lists test files by name, so new operations tests must go into the existing test files (`src/operations/master-catalogue-seed.test.ts`).
- Owner-layout parsing lives in `src/operations/master-catalogue-owner-format.ts`; row reading and cross-workbook barcode and tier-cap checks are in `src/operations/master-catalogue-seed.ts` (`normalizeMasterCatalogueSheets`).
- The target lib has no `String.prototype.replaceAll`; use a global regex.
- Format and refresh doc: `docs/base-list-workbook-format.md` (now also describes the adopt routes). Task 7.1 will add the owner runbook and link it from there.
- Worker DB code for this change is its own module, `workers/src/base-list-database.ts` (spread into `createWorkersDatabase`, typed through `Database extends BaseListDatabase`). Top-up (4.1), sync (4.2) and lock reconcile (5.1) should extend it, reusing `readBaseListState`.
- Adoption is one `INSERT ... SELECT` CTE; brands are created and linked in two follow-up statements (`linkBaseListBrands`) because a CTE cannot see rows another CTE inserted. They only touch the caller's linked products with no brand, so a re-run repairs a half-finished one.
- The supplier is claimed first by an `UPDATE organizations ... WHERE base_list_supplier IS NULL OR = $supplier`, so a different supplier is refused without a read-then-write gap.
- Handler tests for these routes are `*.node.test.ts` (run by `npm run test:db`), since `index-minimal` imports under Node via the Sentry stub. `npm --prefix`, `npx` and `cd` forms of the workers typecheck and workerd vitest are denied in the factory runner, so those could not be run here: CI's `(cd workers && npm run typecheck)` and the workerd `src/shared-domain/base-list.test.ts` are the first run of them.
