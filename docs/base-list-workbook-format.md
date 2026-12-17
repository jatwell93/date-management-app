# Base list workbook format and quarterly refresh

The base SKU list is published from the owner's own workbooks into the shared
master catalogue (`master_catalogue_entries`). This page is the reference for the
workbook layout the seeder reads and for the refresh command. The step-by-step
refresh is in [`base-list-refresh-runbook.md`](./base-list-refresh-runbook.md).
It is separate from
`csv-upload-format.md`, which describes a store's own product upload.

The workbooks hold real supplier data. Keep them in the git-ignored
`supplier-doc-examples/` folder and never commit them: the repository is public.

## Running the seeder

```
npm run seed:master-catalogue -- <fos.xlsx> <ethicals.xlsx> --dry-run
npm run seed:master-catalogue -- <fos.xlsx> <ethicals.xlsx>
```

- Pass one or more workbooks. They are read together as one catalogue, so a
  barcode and the tier caps are checked across all of them.
- Only the **first sheet** of each workbook is read. Other sheets are ignored.
- `--dry-run` reads the database and prints the result without writing.
  It reports `inserted`, `updated`, `unchanged`, `retired`, `reinstated`,
  `tierCounts` (entries per tier), `errors` and `warnings`.
- A live run needs the same target guards as before (`MIGRATION_*` variables and,
  for production, `MIGRATION_SEED_CONFIRMATION`). The retirement and blank-value
  guards still apply: `--confirm-retirements` and `--confirm-blanked-fields`.

## Layouts

The layout is chosen per workbook by its header row. A workbook with a
`Department Description` column is read as the owner layout. Any other workbook
is read as the legacy layout (`Description`, `Barcode`, `Brand`, ...), which is
unchanged.

### Owner layout

| Header                    | Stored in                        | Notes                                     |
| ------------------------- | -------------------------------- | ----------------------------------------- |
| `Item Description`        | `description`                    | Required.                                 |
| `Brand`                   | `brand_name`                     | Required. A blank brand is an error.      |
| `Aliases`                 | `barcode` and `alt_barcodes`     | Required column. See below.               |
| `Department Description`  | `category`                       | Selects this layout. Blank is allowed.    |
| `Category Description`    | `sub_category`                   | Blank is allowed.                         |
| `Price`                   | `rrp`                            | The shelf price. There is no cost column. |
| `API PDE`, `Sigma PDE`, `CH2 PDE` | `api_sku`, `sigma_sku`, `ch2_sku` | See below.                        |
| `500-list`, `5000-list`   | `base_tier`                      | 0/1 flags. A missing column reads as 0.   |

**Tier.** `500-list = 1` gives tier 1 (Free). Otherwise `5000-list = 1` gives
tier 2 (Starter). Otherwise tier 3 (Professional). A row with no price gets no
tier: it is stored but never offered to a store.

**Supplier codes.** A blank or `0` code is missing. A numeric API code shorter
than 6 digits is zero-padded to 6, because Excel strips leading zeros.

**Aliases.** A Python-style tuple of strings, for example
`('192418', '9321299800449', '012345678905')`. It is parsed as data and never
evaluated. A token of 8, 12, 13 or 14 digits that is not one of the row's own
supplier codes is a barcode. The primary barcode is the first 13-digit token,
else the first 12-, 14- or 8-digit token. The other barcodes are stored as
alternate barcodes.

## What stops a publish, and what only warns

Errors refuse the whole run and write nothing:

- A barcode, primary or alternate, on two rows (across all workbooks).
- A Free list over 500, a Free plus Starter list over 5,000, or a listed total
  over 50,000.
- A blank brand or description, an unreadable `Aliases` cell, or a missing
  required column.

Warnings are listed with the file and row number and do not stop the run:

- A row with no barcode is skipped.
- A row with no price is stored without a tier.

## Quarterly refresh

1. Edit the workbooks (prices, brands, the `500-list` and `5000-list` flags).
2. Run the seeder with `--dry-run` and read the counts, the warnings and any
   errors. Fix the workbooks until the errors are gone.
3. Run it live against the target database.

A row that leaves the workbooks is retired, never deleted, and its tier is
cleared. A retired row that returns is reinstated with the tier the workbook
gives it. The first live run after the legacy sample retires those sample
entries, which the retirement guard refuses until it is confirmed on purpose.

## How a store adopts the list

Admins and managers call two Worker routes. The organization, tier and SKU
limit come from the session; a value for any of them in the request is ignored.

- `POST /api/base-list/adopt` with `{ "supplier": "API" | "SIGMA" | "CH2",
  "marginPct": 0-90 }` (margin is a whole percent, default 35). It creates one
  product per active listed entry within the tier that has the chosen
  supplier's code and that the store does not already hold (by primary or
  alternate barcode, or by that code). Order is tier then entry id, capped at
  the SKU limit minus the products held. Retail is the list `Price`; cost is
  `round(Price * (1 - margin / 100), 2)`. Brands are created from the entries
  (`source = 'REFERENCE'`) and linked. It answers `imported`,
  `skippedNoSupplierSku`, `skippedLimit` and `limitReached`.
  - `409` if the store already adopted with a different supplier.
  - `402` with `code: "OVER_PLAN"` while the store holds more products than
    its tier allows.
  - Re-running is safe: held products are skipped and never changed.
- `GET /api/base-list/status` returns the recorded supplier and margin, the
  tier, the SKU limit, the product count, `overPlan`, and how many entries per
  supplier the tier offers.
