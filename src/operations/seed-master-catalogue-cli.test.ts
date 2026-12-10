import assert from 'node:assert/strict';
import test from 'node:test';

import {
  BlankingThresholdExceeded,
  CatalogueSeedValidationError,
  RetirementThresholdExceeded,
  type MasterCatalogueSeedResult,
} from './master-catalogue-seed';
import {
  assertSafeSeedInvocation,
  parseSeedMasterCatalogueArgs,
  serializeSeedMasterCatalogueError,
} from './seed-master-catalogue-cli';

test('parses a workbook path and supported flags', () => {
  assert.deepEqual(parseSeedMasterCatalogueArgs(['catalogue.xlsx']), {
    workbookPaths: ['catalogue.xlsx'],
    dryRun: false,
    confirmRetirements: false,
    confirmBlankedFields: false,
  });
  assert.deepEqual(
    parseSeedMasterCatalogueArgs(['--confirm-retirements', 'catalogue.xlsx', '--dry-run']),
    {
      workbookPaths: ['catalogue.xlsx'],
      dryRun: true,
      confirmRetirements: true,
      confirmBlankedFields: false,
    },
  );
  assert.equal(
    parseSeedMasterCatalogueArgs(['catalogue.xlsx', '--confirm-blanked-fields'])
      .confirmBlankedFields,
    true,
  );
});

test('accepts several workbook paths in one run', () => {
  assert.deepEqual(parseSeedMasterCatalogueArgs(['fos.xlsx', '--dry-run', 'ethicals.xlsx']), {
    workbookPaths: ['fos.xlsx', 'ethicals.xlsx'],
    dryRun: true,
    confirmRetirements: false,
    confirmBlankedFields: false,
  });
});

test('rejects missing paths and unknown flags', () => {
  assert.throws(() => parseSeedMasterCatalogueArgs([]), /workbook path is required/);
  assert.throws(() => parseSeedMasterCatalogueArgs(['--dry-run']), /workbook path is required/);
  assert.throws(
    () => parseSeedMasterCatalogueArgs(['catalogue.xlsx', '--force']),
    /Unknown option: --force/,
  );
});

test('rejects a live production seed from the sample workbook, wherever it was copied', () => {
  const live = { dryRun: false, confirmRetirements: true, confirmBlankedFields: true };
  for (const workbookPaths of [
    ['supplier-doc-examples/sample_100_ipa_price_brands.xlsx'],
    ['/tmp/SAMPLE_100_IPA_PRICE_BRANDS.XLSX'],
    ['full_catalogue.xlsx', 'supplier-doc-examples/sample_100_ipa_price_brands.xlsx'],
  ]) {
    assert.throws(
      () => assertSafeSeedInvocation({ workbookPaths, ...live }, 'production'),
      /Refusing to live-seed the production catalogue from the sample workbook/,
    );
  }

  const sample = ['supplier-doc-examples/sample_100_ipa_price_brands.xlsx'];
  assert.doesNotThrow(() =>
    assertSafeSeedInvocation({ workbookPaths: sample, ...live, dryRun: true }, 'production'),
  );
  assert.doesNotThrow(() =>
    assertSafeSeedInvocation({ workbookPaths: sample, ...live }, 'development'),
  );
  assert.doesNotThrow(() =>
    assertSafeSeedInvocation({ workbookPaths: ['full_catalogue.xlsx'], ...live }, 'production'),
  );
});

test('preserves validation details and the prospective diff in CLI JSON', () => {
  const result: MasterCatalogueSeedResult = {
    inserted: 3,
    updated: 1,
    unchanged: 0,
    retired: 2,
    reinstated: 0,
    skippedBlankRows: 1,
    errorCount: 1,
    errors: [{ row: 7, message: 'Duplicate barcode 123; first seen on row 2' }],
    warnings: [],
    tierCounts: { free: 0, starter: 0, professional: 0, unlisted: 0 },
    retiredBarcodes: ['111', '222'],
    blankedEntries: 1,
    blankedFields: { rrp: 1 },
    dryRun: true,
    seedRunVersion: null,
  };

  assert.deepEqual(serializeSeedMasterCatalogueError(new CatalogueSeedValidationError(result)), {
    name: 'CatalogueSeedValidationError',
    message: 'Master catalogue workbook contains 1 validation error(s)',
    result,
  });
  assert.deepEqual(
    serializeSeedMasterCatalogueError(new RetirementThresholdExceeded(40, 100, 0.4, 0.1)),
    {
      name: 'RetirementThresholdExceeded',
      message: 'Retiring 40 of 100 active catalogue entries (0.4) exceeds threshold 0.1',
      retired: 40,
      activeBefore: 100,
      proportion: 0.4,
      threshold: 0.1,
    },
  );
  assert.deepEqual(
    serializeSeedMasterCatalogueError(
      new BlankingThresholdExceeded(30, 100, 0.3, 0.1, { rrp: 30, metroPrice: 30 }),
    ),
    {
      name: 'BlankingThresholdExceeded',
      message:
        'Blanking stored values on 30 of 100 existing catalogue entries (0.3) exceeds threshold 0.1; fields: {"rrp":30,"metroPrice":30}',
      blankedEntries: 30,
      matchedEntries: 100,
      proportion: 0.3,
      threshold: 0.1,
      blankedFields: { rrp: 30, metroPrice: 30 },
    },
  );
  assert.deepEqual(serializeSeedMasterCatalogueError(new Error('connect ECONNREFUSED')), {
    name: 'Error',
    message: 'connect ECONNREFUSED',
  });
  assert.deepEqual(serializeSeedMasterCatalogueError('plain'), {
    name: 'Error',
    message: 'plain',
  });
});
