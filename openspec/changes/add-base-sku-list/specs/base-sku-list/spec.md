## Purpose

Give every store a ready-made starter catalogue sized to its subscription tier, with retail prices from the list and cost prices estimated from a margin the store chooses, so a store can start without uploading its own POS export. The owner marks each row with the lowest tier that includes it. Stores adopt the list, top it up, and refresh its prices without losing their own edits.

## ADDED Requirements

### Requirement: The owner publishes a tiered base list

The system SHALL let the owner publish the base list from one or more workbooks. Each row carries supplier codes, a description, a department, a category, a brand, a retail price, a set of barcodes, and tier flags. A row flagged for the 500 list SHALL belong to Free and above; a row flagged for the 5,000 list SHALL belong to Starter and above; every other row SHALL belong to Professional. Publishing SHALL be an operator action that tenants never perform.

#### Scenario: Tier flags set each row's lowest tier

- **GIVEN** a row with 500-list 1, a row with 5000-list 1 and 500-list 0, and a row with both flags 0
- **WHEN** the owner publishes the workbook
- **THEN** the rows belong to Free, Starter and Professional respectively

#### Scenario: A dry run shows the diff without writing

- **GIVEN** a valid refreshed workbook
- **WHEN** the owner publishes it as a dry run
- **THEN** the report shows entries added, changed and retired, and the row counts per tier
- **AND** the database is unchanged

#### Scenario: A refresh that would retire too much is refused

- **GIVEN** a workbook that would retire more than the retirement threshold of the active catalogue
- **WHEN** the owner publishes it without explicit confirmation
- **THEN** the publish is refused and nothing is written

#### Scenario: A retired entry leaves the list

- **GIVEN** a listed entry that the new workbook no longer contains
- **WHEN** the owner publishes the workbook
- **THEN** the entry is retired, not deleted, and its tier is cleared
- **AND** it is excluded from adoption, top-up and sync

### Requirement: Publishing enforces the tier caps

The system SHALL refuse a publish in which more than 500 rows belong to Free, or more than 5,000 rows belong to Free and Starter together, or more than 50,000 rows are listed. The refusal SHALL state each tier's count and cap, and SHALL write nothing.

#### Scenario: An over-full Starter tier is refused

- **GIVEN** workbooks in which 5,108 rows belong to Free or Starter
- **WHEN** the owner publishes them
- **THEN** the publish is refused with "Starter: 5,108 of 5,000"
- **AND** nothing is written

### Requirement: Publishing normalises codes and barcodes

The system SHALL restore leading zeros to numeric API codes shorter than six digits and SHALL treat a supplier code of 0 as missing. It SHALL read every barcode-shaped code in a row's aliases, choose the first 13-digit code as the primary barcode (falling back to a 12-, 14- or 8-digit code), and keep the rest as alternate barcodes.

#### Scenario: A stripped API code is padded

- **GIVEN** a row whose API code was saved by the spreadsheet as 17596
- **WHEN** the owner publishes it
- **THEN** the entry's API code is 017596

#### Scenario: A row with several barcodes keeps them all

- **GIVEN** a row whose aliases hold the API code, a 14-digit carton code and a 13-digit EAN
- **WHEN** the owner publishes it
- **THEN** the 13-digit EAN is the primary barcode and the 14-digit code is an alternate barcode
- **AND** the API code is not treated as a barcode

### Requirement: Publishing reports rows it cannot list

The system SHALL refuse a publish in which one barcode belongs to more than one row, naming the rows. A row with no barcode SHALL be skipped. A row with no retail price SHALL be published to the catalogue but left out of the base list. Both SHALL be reported with their row numbers so the owner can fix them.

#### Scenario: A shared barcode is refused

- **GIVEN** two rows that both list barcode 9300000000001
- **WHEN** the owner publishes the workbooks
- **THEN** the publish fails naming both rows and nothing is written

#### Scenario: Gaps are reported, not fatal

- **GIVEN** a row with no barcode and another row with no price
- **WHEN** the owner publishes the workbooks
- **THEN** the first row is skipped and the second is not part of the base list
- **AND** the report lists both with their row numbers

### Requirement: A tier's allowance is the rows its tier includes

The system SHALL treat a store's base-list allowance as the listed rows that belong to its tier or a lower one: Free rows for Free, Free and Starter rows for Starter, and every listed row for Professional and above. The allowance SHALL be resolved from the organization's current tier on the server, never from client input.

#### Scenario: A free store sees only Free rows

- **GIVEN** a base list with 495 Free, 4,500 Starter and 1,300 Professional rows, and a Free-tier organization
- **WHEN** the store asks what it can import
- **THEN** only the 495 Free rows are offered

#### Scenario: Clients cannot widen the allowance

- **GIVEN** a Free-tier organization
- **WHEN** a request supplies a tier, limit or organization identifier in its payload
- **THEN** the payload value is ignored and the allowance comes from the authenticated organization's tier

### Requirement: Cost is estimated from the store's margin

The system SHALL estimate each base-list product's cost as its retail price multiplied by one minus the organization's target gross margin, rounded to the cent. The margin SHALL default to 35%, SHALL be chosen by the store when it adopts, and SHALL accept whole percentages from 0 to 90. The system SHALL show such a cost as estimated until the store edits it.

#### Scenario: The default margin sets the cost

- **GIVEN** an entry with retail price 10.00
- **WHEN** a store adopts the list with the default margin
- **THEN** the product's cost is 6.50 and is shown as estimated

#### Scenario: A store-chosen margin sets the cost

- **GIVEN** an entry with retail price 20.00
- **WHEN** a store adopts the list with a 40% margin
- **THEN** the product's cost is 12.00

#### Scenario: An out-of-range margin is refused

- **GIVEN** an admin adopting the list
- **WHEN** they submit a margin of 95%
- **THEN** the request is refused and nothing is written

### Requirement: A store can adopt the base list with one supplier

The system SHALL let an organization's admin or manager adopt the base list instead of uploading its own, choosing exactly one supplier from API, Sigma or CH2 and a target margin. Adoption SHALL create one product per allowed, active entry with the chosen supplier's SKU, the primary barcode, the name, the list retail price, the estimated cost and the catalogue's brand. It SHALL record the supplier and margin on the organization, and SHALL be repeatable without duplicates.

#### Scenario: Adopting prefills the catalogue

- **GIVEN** a Free-tier organization with no products
- **WHEN** an admin adopts the base list with supplier Sigma
- **THEN** products exist for the allowed entries that have a Sigma SKU
- **AND** each product's SKU is its Sigma SKU, with the list retail price and estimated cost
- **AND** the organization records Sigma and its margin

#### Scenario: Entries without the chosen supplier's SKU are skipped and counted

- **GIVEN** an allowed entry with no CH2 SKU
- **WHEN** an organization adopts the base list with supplier CH2
- **THEN** that entry is not imported and does not count toward the SKU limit
- **AND** the result reports how many entries were skipped for lacking a CH2 code

#### Scenario: Adoption never exceeds the SKU limit

- **GIVEN** a Free-tier organization already holding 480 products
- **WHEN** it adopts the base list
- **THEN** at most 20 further products are created
- **AND** the result reports that the limit was reached

#### Scenario: Re-running adoption does not duplicate

- **GIVEN** an organization that already adopted the base list
- **WHEN** adoption runs again with the same supplier
- **THEN** no product is duplicated and existing products are not changed

#### Scenario: Existing products win over the list, including alternate barcodes

- **GIVEN** an organization with its own product whose barcode is an entry's alternate barcode
- **WHEN** it adopts the base list containing that entry
- **THEN** the store's own product is kept unchanged
- **AND** no second product is created for that entry

#### Scenario: Team members cannot adopt

- **GIVEN** a user whose role is team member
- **WHEN** they request adoption
- **THEN** the request is refused with a permission error and nothing is written

#### Scenario: The organization comes from the session

- **GIVEN** an admin of organization A who sends organization B's identifier in the request
- **WHEN** adoption runs
- **THEN** only organization A's products are created and organization B is untouched

### Requirement: Adoption is a choice, not a requirement

The system SHALL offer a store with no products the choice between adopting the base list and uploading its own POS export. Choosing to upload SHALL leave the existing upload flow unchanged, and the store SHALL remain able to adopt the base list later.

#### Scenario: A store uploads its own list instead

- **GIVEN** a new organization at the first-run choice
- **WHEN** the admin chooses to upload their own list
- **THEN** the existing upload flow starts and no base-list products are created

### Requirement: A store can top up from the base list within its limit

The system SHALL let an admin or manager add allowed base-list products that the store does not yet hold, up to the tier's SKU limit, using the supplier and margin already recorded for the organization. Top-up SHALL work for stores that began with their own list. Top-up SHALL never delete or change existing products.

#### Scenario: An upgrade makes more of the list available

- **GIVEN** a store that adopted the list on Free and upgrades to Starter
- **WHEN** an admin tops up
- **THEN** products for the Starter rows are added
- **AND** the Free products are unchanged

#### Scenario: A store that began with its own list tops up

- **GIVEN** an organization with its own 200 products and no recorded base-list supplier
- **WHEN** an admin tops up and chooses a supplier and margin
- **THEN** allowed entries not already present are added up to the limit
- **AND** the chosen supplier and margin are recorded

### Requirement: Price sync updates only untouched prices

The system SHALL tell a store when the base list has newer retail prices than the ones it last imported. On request by an admin or manager, the system SHALL update base-list products whose cost and retail price still equal what was last imported, setting the new retail price and re-estimating cost from the organization's margin. Edited prices SHALL NOT change. The result SHALL report updated, edited-skipped and retired counts.

#### Scenario: An untouched price follows the list

- **GIVEN** a base-list product whose prices still equal what was last imported, in a store with a 35% margin
- **WHEN** the owner raises that entry's retail price to 12.00 and the store syncs
- **THEN** the product's retail price becomes 12.00 and its estimated cost 7.80

#### Scenario: An edited price is kept

- **GIVEN** a base-list product whose cost the store changed after import
- **WHEN** the store syncs
- **THEN** the product's prices are unchanged
- **AND** it is counted as skipped because the store edited it

#### Scenario: A retired entry leaves the store's product alone

- **GIVEN** a base-list product whose entry the owner has since retired
- **WHEN** the store syncs
- **THEN** the product is kept and unchanged, and counted as retired

#### Scenario: A new margin re-estimates untouched costs

- **GIVEN** a store with a 35% margin and untouched base-list products
- **WHEN** an admin syncs with a 30% margin
- **THEN** the organization's margin becomes 30% and untouched products' costs are re-estimated from it

### Requirement: A store over its limit is frozen, not purged

The system SHALL never delete products because of a tier change. When an organization holds more products than its tier allows, the system SHALL lock the excess base-list products, Professional rows before Starter rows before Free rows, and exclude them from product lookup and new-expiry entry. Products the store uploaded or created itself SHALL never be locked. Locks SHALL clear when the store upgrades or falls back under its limit.

#### Scenario: A downgrade locks the excess list products

- **GIVEN** a Professional store holding 5,000 base-list products, 495 of them Free rows
- **WHEN** it downgrades to Free
- **THEN** all 5,000 products remain stored
- **AND** every product that is not a Free row is locked and cannot be found when adding an expiry

#### Scenario: Own products are never locked

- **GIVEN** a downgraded store with 300 own products and 2,000 base-list products
- **WHEN** locks are reconciled for the Free limit
- **THEN** none of the 300 own products is locked
- **AND** only 200 base-list products remain unlocked

#### Scenario: Upgrading clears the lock

- **GIVEN** a downgraded store with locked products
- **WHEN** it upgrades to a tier whose limit covers them
- **THEN** the locks are cleared and the products are available again

### Requirement: A frozen store keeps its history and cannot grow

While an organization is over its limit, existing expiry records for locked products SHALL remain visible and unchanged, and adoption, top-up and sync SHALL be refused with a message that the store is over its plan.

#### Scenario: Growth actions are refused while over the limit

- **GIVEN** an organization above its tier's SKU limit
- **WHEN** an admin attempts adoption, top-up or sync
- **THEN** the request is refused with an over-plan message and nothing is written

#### Scenario: Existing expiries on locked products stay visible

- **GIVEN** a locked product with three active expiry items
- **WHEN** the store views its expiries
- **THEN** all three items are still shown and unchanged
