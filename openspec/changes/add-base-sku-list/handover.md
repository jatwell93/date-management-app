# Handover: add-base-sku-list

Updated: 2026-12-13 · main at 31320c63

## State

Done and merged: 1.1 (migration `0021`, #844), 1.2 (applied to production, #848), 2.1 (seeder, #847), 3.1 (adopt routes, #849). Task 3.3 (alternate-barcode enrichment) is built on branch `feature/factory-add-base-sku-list-3.3` and awaits the owner's merge. It adds an `alt_barcode_candidates` CTE to `enrichImportedProductsSafely` in `workers/src/upload/catalogue-import.ts`, tried after the primary barcode and before the SKU match, and only when exactly one active entry holds the barcode. Tests: `workers/src/upload/catalogue-enrichment-alt-barcode.pglite.node.test.ts`.

## Next

Task 3.2 (first-run UI), unblocked now that 3.1 is on `main`. Then 3.4 (products page), 4.1, 4.2, 5.1 and 6.1.

## Open PRs

- Task 3.3 PR: opened with this handover; check state with `node pr-feedback.js <n>`.

## Waiting on the user

- Merge of the task 3.3 PR.

## Learnings

- `package.json` is a protected path, and `test:operations` lists test files by name, so new operations tests must go into the existing test files (`src/operations/master-catalogue-seed.test.ts`).
- Owner-layout parsing lives in `src/operations/master-catalogue-owner-format.ts`; row reading and cross-workbook barcode and tier-cap checks are in `src/operations/master-catalogue-seed.ts` (`normalizeMasterCatalogueSheets`).
- The target lib has no `String.prototype.replaceAll`; use a global regex.
- Format and refresh doc: `docs/base-list-workbook-format.md`. Task 7.1 will add the owner runbook and link it from there.
- Worker DB code for this change is its own module, `workers/src/base-list-database.ts`. Top-up (4.1), sync (4.2) and lock reconcile (5.1) should extend it, reusing `readBaseListState`.
- Adoption is one `INSERT ... SELECT` CTE; brands are created and linked in two follow-up statements (`linkBaseListBrands`). The supplier is claimed first by a guarded `UPDATE organizations`.
- Handler and pglite tests for Worker code are `*.node.test.ts` (run by `npm run test:db`).
- The factory runner has no `workers/node_modules` installed, so `npm run test:db` and the workers typecheck cannot run there (`vitest: not found`). Only `npm run lint` ran for 3.3; CI is the first run of the new pglite test.
