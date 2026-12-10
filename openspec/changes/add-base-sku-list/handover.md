# Handover: add-base-sku-list

Updated: 2026-12-10 · main at a4aa1704

## State

Migration `0021` is merged (task 1.1, #844). Task 2.1 (seeder reads the owner's workbooks) is built on branch `feature/factory-add-base-sku-list-2.1` and awaits the owner's merge. The seeder now reads the owner layout and the legacy one, several workbooks per run, and reports per-tier counts and row warnings.

## Next

Task 1.2 (owner): apply `0021` to production per `docs/migrations-deploy-runbook.md`. Every Worker task (3.1, 3.3, 6.1) is blocked by it, so the factory has nothing else to build until the owner does this.

## Open PRs

- Task 2.1 PR: opened with this handover; check state with `node pr-feedback.js <n>`.

## Waiting on the user

- Task 1.2 (owner): production apply of `0021`, then remove any `needs-human` label so Worker tasks start.

## Learnings

- `package.json` is a protected path, and `test:operations` lists test files by name, so new operations tests must go into the existing test files (`src/operations/master-catalogue-seed.test.ts`).
- Owner-layout parsing lives in `src/operations/master-catalogue-owner-format.ts`; row reading and cross-workbook barcode and tier-cap checks are in `src/operations/master-catalogue-seed.ts` (`normalizeMasterCatalogueSheets`).
- The target lib has no `String.prototype.replaceAll`; use a global regex.
- Format and refresh doc: `docs/base-list-workbook-format.md`. Task 7.1 will add the owner runbook and link it from there.
