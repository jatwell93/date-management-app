# product-removal Specification

## Purpose
Let a store remove products it no longer carries, freeing plan room while keeping their recorded history.

## Requirements

### Requirement: Admins and managers can remove a product

The system SHALL let an admin or manager remove a product after a confirmation,
and SHALL refuse the request from any other role. The organization is derived
from the caller's auth claims, never from client input.

#### Scenario: Removing a product

- **WHEN** a manager confirms removal of a product with no open expiry entries
- **THEN** it no longer appears in the product list, search or scanning
- **AND** it no longer counts toward the plan's product limit

#### Scenario: Open expiry entries

- **WHEN** the product still has expiry entries that are neither sold nor written off
- **THEN** the removal is refused with the number of entries and where to clear them

### Requirement: Removal keeps history

The system SHALL keep the sales, write-off and credit claim records of a removed
product.

#### Scenario: Product with written-off stock

- **WHEN** a product whose entries are all written off is removed
- **THEN** its loss figures remain in the reports

### Requirement: Removal is remembered until the product is added again

The system SHALL NOT add a removed product back through a base list top-up, and
SHALL restore it when its barcode or SKU is created or imported again.

#### Scenario: Top-up after removal

- **WHEN** a store removes a base list product and runs a top-up
- **THEN** the product stays removed

### Requirement: Removal frees plan room

The system SHALL recalculate frozen products when one is removed.

#### Scenario: Over-plan store

- **WHEN** an over-plan store removes a visible product
- **THEN** one frozen base list product becomes available again
