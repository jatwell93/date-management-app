# Base list workbook format and quarterly refresh

The base SKU list is published from the owner's own workbooks into the shared
master catalogue (`master_catalogue_entries`). This page is the reference for the
workbook layout the seeder reads and for the refresh command. It is separate from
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
