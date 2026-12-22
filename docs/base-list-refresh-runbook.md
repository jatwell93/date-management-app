# Base list quarterly refresh runbook

For the owner. Use it to refresh the shared base SKU list from the supplier
workbooks. The workbook layout, the tier rules and the errors are in
[`base-list-workbook-format.md`](./base-list-workbook-format.md). Target
environment variables and the Neon steps are in
[`migrations-deploy-runbook.md`](./migrations-deploy-runbook.md).

The workbooks hold real supplier data. Keep them in the git-ignored
`supplier-doc-examples/` folder. Never commit them or paste rows from them into
a pull request or issue: the repository is public.

## What a refresh does

The seeder reads every workbook as one catalogue and compares it with
`master_catalogue_entries`. A row is inserted, updated, left unchanged, retired
(it left the workbooks) or reinstated (it came back). Nothing is deleted.
Stores are not touched by the seeder: each store picks up new prices with
"sync" on its products page, and new rows with "top-up".

## Before you start

- Node 22 and `npm ci` done at the repository root.
- The workbooks, edited for this quarter (prices, brands, the `500-list` and
  `5000-list` flags). Only the first sheet of each is read.
- A scratch database for the rehearsal (a Neon branch of production is the
  easiest) and, for the live run, the production connection details held by the
  owner.

## 1. Edit the sheets

Edit the workbooks in `supplier-doc-examples/`. Keep Free (`500-list`) at 500
rows or fewer and Free plus Starter at 5,000 or fewer. A barcode may appear on
one row only, across all workbooks.

## 2. Rehearse on a scratch database

Set the target. Use the scratch database's direct (unpooled) URL.

```bash
DATABASE_URL_UNPOOLED="<scratch direct URL>" \
MIGRATION_ALLOWED_HOST=<scratch-host> \
MIGRATION_ALLOWED_DATABASE=neondb \
MIGRATION_ENVIRONMENT=staging \
MIGRATION_TARGET_KIND=primary \
MIGRATION_ROLE=neondb_owner \
npm run seed:master-catalogue -- supplier-doc-examples/<fos>.xlsx supplier-doc-examples/<ethicals>.xlsx --dry-run
```

The script compiles first, so the first run takes a little longer. It prints
JSON and writes nothing.

## 3. Read the dry run

| Field                                  | What to check                                                                      |
| -------------------------------------- | ---------------------------------------------------------------------------------- |
| `errors`                               | Must be empty. Each error names the file and row. Fix the sheet and run again.     |
| `warnings`                             | Rows with no barcode (skipped) or no price (stored, never offered). Accept or fix. |
| `tierCounts`                           | Tier 1 at most 500, tiers 1 and 2 together at most 5,000.                          |
| `inserted`, `updated`, `unchanged`     | Match what you edited. A large `updated` you did not expect means a wrong column.  |
| `retired`, `retiredBarcodes`           | Rows that left the sheets. Every barcode here should be one you removed on purpose. |
| `blankedEntries`, `blankedFields`      | Stored values a blank cell would erase. A renamed column shows up here.            |

If the run fails validation it prints the error and the prospective diff on
stderr and exits non-zero. Nothing is written.

## 4. The guards on a live run

- **Retirement guard.** A live run refuses to retire more than 10% of the active
  entries. Override the share with `MASTER_CATALOGUE_RETIREMENT_THRESHOLD`
  (0 to 1). Confirm a larger retirement on purpose with `--confirm-retirements`,
  after you have read `retiredBarcodes` in the dry run. The first live run of the
  real sheets retires the legacy sample entries and needs this flag.
- **Blank-value guard.** The same threshold applies to stored values that would
  be blanked. `--confirm-blanked-fields` confirms it, after you have read
  `blankedFields`.
- **Production confirmation.** A live run needs `MIGRATION_TARGET_KIND=primary`,
  `MIGRATION_ROLE` set to the migration role, and for production
  `MIGRATION_CONFIRM_PRODUCTION="APPLY <host>/<database>"` and
  `MIGRATION_SEED_CONFIRMATION="SEED <host>/<database>"`, typed with the real
  host and database. A missing or mistyped value stops the run.
- **Sample workbook.** A live production run refuses a file named like the
  checked-in 100-row sample.

## 5. Live run on the scratch database

Run step 2 again without `--dry-run`, adding
`MIGRATION_SEED_CONFIRMATION` only if the scratch target is declared as
production. Run the dry run once more: it should report everything `unchanged`
and nothing to insert, update or retire. That shows the live run was complete
and repeatable.

## 6. Live run on production

Only after the scratch run matches the dry run you read.

```bash
DATABASE_URL_UNPOOLED="<production direct URL>" \
MIGRATION_ALLOWED_HOST=<production-host> \
MIGRATION_ALLOWED_DATABASE=neondb \
MIGRATION_ENVIRONMENT=production \
MIGRATION_TARGET_KIND=primary \
MIGRATION_ROLE=neondb_owner \
MIGRATION_CONFIRM_PRODUCTION="APPLY <production-host>/neondb" \
MIGRATION_SEED_CONFIRMATION="SEED <production-host>/neondb" \
npm run seed:master-catalogue -- supplier-doc-examples/<fos>.xlsx supplier-doc-examples/<ethicals>.xlsx
```

Dry run against production first (same command with `--dry-run` and without
`MIGRATION_SEED_CONFIRMATION`), read it as in step 3, then run live. Add
`--confirm-retirements` or `--confirm-blanked-fields` only if a guard refused
and you agree with what the dry run listed.

## 7. After the run

- Run the dry run again. It should report no inserts, updates or retirements.
- Open a store that adopted the list: the products page shows "new prices
  available" when an untouched product's list price changed. Syncing there
  applies them.
- Record the date and the counts in the tracking issue. Do not paste rows.
