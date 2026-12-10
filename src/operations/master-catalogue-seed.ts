/**
 * Master-catalogue seeding (task 3.4, issue #393).
 *
 * Replaces `SeedService.seedMasterCatalogue` and its Prisma-bound runner
 * (`backend/scripts/seed-master-catalogue.ts`). The shared master catalogue is
 * upserted by barcode from a curated workbook: new barcodes are inserted,
 * changed rows updated, rows the workbook no longer lists are retired (never
 * deleted — tenant products still reference them), and a retired row that
 * returns is reinstated in place. Every live run appends one
 * `catalogue_seed_runs` row.
 *
 * Three guardrails carry over unchanged: a workbook with any validation error
 * writes nothing; a run that would retire more than the threshold share of the
 * active catalogue is refused unless explicitly confirmed; and `dryRun`
 * reports the prospective diff without touching the database.
 *
 * Three things are deliberately different from the Express seeder:
 *
 *   - A run that would blank stored values on more than the threshold share of
 *     the entries it matches is refused unless explicitly confirmed. Optional
 *     columns are matched by exact header, so a renamed `RRP $` reads as empty
 *     on every row and would otherwise null every stored price with no error.
 *   - Text fields are formula-escaped on the way in. The catalogue feeds brand
 *     and product text into every tenant, and the repository rule is that the
 *     control sits at ingestion (`shared/domain/csv-injection.ts`). The Express
 *     seeder stored workbook text raw.
 *   - A workbook missing a required column fails once, on the header, instead
 *     of once per data row.
 *
 * This module is database- and file-format-agnostic: it takes rows already
 * read from a sheet and a `MigrationClient`, so the same code runs against
 * `pg` in the CLI and against pglite in tests.
 */
import { escapeSpreadsheetFormula } from '../../shared/domain/csv-injection';
import { MigrationExecutionError, type MigrationClient } from '../database/migrations/runner';
import {
  BASE_TIER_CAPS,
  chooseBarcodes,
  isFlagOn,
  normalizeSupplierCode,
  parseAliasTokens,
  tierFromFlags,
} from './master-catalogue-owner-format';

export const SAMPLE_WORKBOOK_NAME = 'sample_100_ipa_price_brands.xlsx';
export const DEFAULT_RETIREMENT_THRESHOLD = 0.1;

const REQUIRED_HEADERS = ['Description', 'Barcode', 'Brand'] as const;
const UPSERT_BATCH_SIZE = 1000;

/** Entry fields a workbook may leave empty. Every one of them is nullable in the table. */
const OPTIONAL_FIELDS = [
  'apiSku',
  'sigmaSku',
  'ch2Sku',
  'manufacturerName',
  'category',
  'subCategory',
  'rrp',
  'metroPrice',
  'baseTier',
] as const;
export type OptionalField = (typeof OPTIONAL_FIELDS)[number];

export interface MasterCatalogueSeedEntry {
  barcode: string;
  description: string;
  apiSku: string | null;
  sigmaSku: string | null;
  ch2Sku: string | null;
  brandName: string;
  manufacturerName: string | null;
  category: string | null;
  subCategory: string | null;
  rrp: number | null;
  metroPrice: number | null;
  /** 1 Free, 2 Starter, 3 Professional; null when the entry is not in the base list. */
  baseTier: number | null;
  /** Barcodes other than `barcode` that identify the same product. */
  altBarcodes: string[];
}

/** `file` is set when the row came from a named workbook. */
export interface MasterCatalogueRowError {
  row: number;
  message: string;
  file?: string;
}

export type MasterCatalogueRowWarning = MasterCatalogueRowError;

export interface MasterCatalogueParseResult {
  entries: MasterCatalogueSeedEntry[];
  skipped: number;
  errors: MasterCatalogueRowError[];
  /** Gaps that do not stop a publish: a row skipped for no barcode, a row stored without a price. */
  warnings: MasterCatalogueRowWarning[];
}

/** Entries per tier as the workbook lists them; `unlisted` holds the entries with no tier. */
export interface BaseTierCounts {
  free: number;
  starter: number;
  professional: number;
  unlisted: number;
}

/** One workbook's rows (header first). `name` labels its errors; null for an unnamed sheet. */
export interface MasterCatalogueSheet {
  name: string | null;
  rows: unknown[][];
}

export interface MasterCatalogueSeedResult {
  inserted: number;
  updated: number;
  unchanged: number;
  retired: number;
  reinstated: number;
  skippedBlankRows: number;
  errorCount: number;
  errors: MasterCatalogueRowError[];
  warnings: MasterCatalogueRowWarning[];
  /** Entries per base-list tier in the workbook. */
  tierCounts: BaseTierCounts;
  retiredBarcodes: string[];
  /** Existing entries that would lose a stored value in at least one optional field. */
  blankedEntries: number;
  /** Per optional field, how many existing entries would go from a value to none. */
  blankedFields: Partial<Record<OptionalField, number>>;
  dryRun: boolean;
  /** `catalogue_seed_runs.version` written by a live run; null for a dry run. */
  seedRunVersion: number | null;
}

export interface MasterCatalogueSeedOptions {
  /** Recorded as `catalogue_seed_runs.source_file_name`. */
  sourceFileName: string;
  dryRun?: boolean;
  confirmRetirements?: boolean;
  confirmBlankedFields?: boolean;
  /**
   * Share, 0 to 1, a run may change unconfirmed: of the active catalogue for
   * retirements, and of the entries the workbook matches for blanked fields.
   */
  retirementThreshold?: number;
  now?: Date;
}

export class CatalogueSeedValidationError extends Error {
  constructor(public readonly result: MasterCatalogueSeedResult) {
    super(`Master catalogue workbook contains ${result.errorCount} validation error(s)`);
    this.name = 'CatalogueSeedValidationError';
  }
}

export class RetirementThresholdExceeded extends Error {
  constructor(
    public readonly retired: number,
    public readonly activeBefore: number,
    public readonly proportion: number,
    public readonly threshold: number,
  ) {
    super(
      `Retiring ${retired} of ${activeBefore} active catalogue entries (${proportion}) exceeds threshold ${threshold}`,
    );
    this.name = 'RetirementThresholdExceeded';
  }
}

/**
 * Thrown when a run would blank stored values across more of the catalogue
 * than the threshold allows. A renamed or misspelled optional column makes
 * every row read as empty for that field, with no row-level error to show for
 * it; this is what stops that from nulling a column for the whole catalogue.
 */
export class BlankingThresholdExceeded extends Error {
  constructor(
    public readonly blankedEntries: number,
    public readonly matchedEntries: number,
    public readonly proportion: number,
    public readonly threshold: number,
    public readonly blankedFields: Partial<Record<OptionalField, number>>,
  ) {
    super(
      `Blanking stored values on ${blankedEntries} of ${matchedEntries} existing catalogue entries (${proportion}) exceeds threshold ${threshold}; fields: ${JSON.stringify(blankedFields)}`,
    );
    this.name = 'BlankingThresholdExceeded';
  }
}

function isProportion(value: number): boolean {
  return Number.isFinite(value) && value >= 0 && value <= 1;
}

/** Parses `MASTER_CATALOGUE_RETIREMENT_THRESHOLD`; unset or blank means the default. */
export function resolveRetirementThreshold(configured: string | undefined): number {
  if (configured == null || configured.trim() === '') return DEFAULT_RETIREMENT_THRESHOLD;
  const threshold = Number(configured);
  if (!isProportion(threshold)) {
    throw new Error(
      'MASTER_CATALOGUE_RETIREMENT_THRESHOLD must be a number between 0 and 1 inclusive',
    );
  }
  return threshold;
}

function textValue(value: unknown): string | null {
  if (value == null) return null;
  const normalized = String(value).trim();
  return normalized || null;
}

function safeTextValue(value: unknown): string | null {
  const text = textValue(value);
  return text == null ? null : escapeSpreadsheetFormula(text);
}

function skuValue(value: unknown): string | null {
  return safeTextValue(value)?.toUpperCase() ?? null;
}

function priceValue(value: unknown): number | null {
  const text = textValue(value);
  if (text == null) return null;
  const parsed = Number(text.replace(/[$,]/g, ''));
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * Turns sheet rows (header first) into catalogue entries. Row numbers in
 * errors are 1-based sheet rows, so the header is row 1 and the first data
 * row is row 2.
 */
export function normalizeMasterCatalogueRows(rows: unknown[][]): MasterCatalogueParseResult {
  return normalizeMasterCatalogueSheets([{ name: null, rows }]);
}

/**
 * Turns several workbooks' rows into one set of entries. Each sheet is read in
 * the layout its header picks, and barcodes (primary and alternate) are unique
 * across every sheet. Tier caps are checked over the whole set.
 */
export function normalizeMasterCatalogueSheets(
  sheets: MasterCatalogueSheet[],
): MasterCatalogueParseResult {
  const state: ParseState = {
    entries: [],
    skipped: 0,
    errors: [],
    warnings: [],
    barcodeRows: new Map(),
  };
  for (const sheet of sheets) readSheet(sheet, state);
  checkTierCaps(state);
  const { entries, skipped, errors, warnings } = state;
  return { entries, skipped, errors, warnings };
}

interface ParseState extends MasterCatalogueParseResult {
  /** Every barcode seen so far, with where it was first seen. */
  barcodeRows: Map<string, string>;
}

/** What a data row yields: an entry (with warnings), a rejection, or a skip. */
type RowReading =
  { entry: MasterCatalogueSeedEntry; warnings: string[] } | { error: string } | { skip: string };

interface Layout {
  required: readonly string[];
  read: (at: (name: string) => unknown) => RowReading;
}

function located(item: MasterCatalogueRowError, name: string | null): MasterCatalogueRowError {
  return name === null ? item : { ...item, file: name };
}

function readSheet(sheet: MasterCatalogueSheet, state: ParseState): void {
  const [headerRow = [], ...dataRows] = sheet.rows;
  const headers = new Map(
    headerRow.map((header, index) => [textValue(header)?.toUpperCase() ?? '', index]),
  );
  const layout = headers.has('DEPARTMENT DESCRIPTION') ? OWNER_LAYOUT : LEGACY_LAYOUT;
  const missing = layout.required.filter((name) => !headers.has(name.toUpperCase()));
  if (missing.length > 0) {
    const message = `Header row is missing required column(s): ${missing.join(', ')}`;
    state.errors.push(located({ row: 1, message }, sheet.name));
    return;
  }
  dataRows.forEach((row, index) => readDataRow(sheet.name, layout, headers, row, index + 2, state));
}

function readDataRow(
  name: string | null,
  layout: Layout,
  headers: Map<string, number>,
  row: unknown[],
  rowNumber: number,
  state: ParseState,
): void {
  if (isBlankRow(row)) {
    state.skipped += 1;
    return;
  }
  const reading = layout.read((column) => cellAt(headers, row, column));
  const where = located({ row: rowNumber, message: '' }, name);
  if ('error' in reading) {
    state.errors.push({ ...where, message: reading.error });
  } else if ('skip' in reading) {
    state.warnings.push({ ...where, message: reading.skip });
  } else {
    acceptEntry(reading, where, state);
  }
}

/** Adds the entry unless one of its barcodes is already taken by an earlier row. */
function acceptEntry(
  reading: { entry: MasterCatalogueSeedEntry; warnings: string[] },
  where: MasterCatalogueRowError,
  state: ParseState,
): void {
  const { entry } = reading;
  const barcodes = [entry.barcode, ...entry.altBarcodes];
  const taken = barcodes.find((barcode) => state.barcodeRows.has(barcode));
  if (taken !== undefined) {
    const first = state.barcodeRows.get(taken);
    state.errors.push({ ...where, message: `Duplicate barcode ${taken}; first seen on ${first}` });
    return;
  }
  const place = where.file === undefined ? `row ${where.row}` : `${where.file} row ${where.row}`;
  for (const barcode of barcodes) state.barcodeRows.set(barcode, place);
  state.entries.push(entry);
  for (const message of reading.warnings) state.warnings.push({ ...where, message });
}

/** Adds an error for each tier whose cumulative count is over its cap. */
function checkTierCaps(state: ParseState): void {
  for (const { tier, cap, label } of BASE_TIER_CAPS) {
    const count = state.entries.filter((e) => e.baseTier !== null && e.baseTier <= tier).length;
    if (count > cap) {
      state.errors.push({
        row: 1,
        message: `The ${label} list has ${count} entries; the cap is ${cap}`,
      });
    }
  }
}

function isBlankRow(row: unknown[]): boolean {
  return row.every((value) => textValue(value) == null);
}

function cellAt(headers: Map<string, number>, row: unknown[], name: string): unknown {
  const index = headers.get(name.toUpperCase());
  return index == null ? undefined : row[index];
}

/** The entry a legacy-layout row describes, or the reason it is rejected. */
function readLegacyRow(at: (name: string) => unknown): RowReading {
  const description = safeTextValue(at('Description'));
  const barcode = safeTextValue(at('Barcode'));
  const brandName = safeTextValue(at('Brand'));
  if (!description || !barcode || !brandName) {
    return { error: 'Description, barcode, and brand are required' };
  }
  return {
    warnings: [],
    entry: {
      barcode,
      description,
      apiSku: skuValue(at('API PDE')),
      sigmaSku: skuValue(at('Sigma PDE')),
      ch2Sku: skuValue(at('CH2 PDE')),
      brandName,
      manufacturerName: safeTextValue(at('Manufacturer')),
      category: safeTextValue(at('Category')),
      subCategory: safeTextValue(at('Sub-Category')),
      rrp: priceValue(at('RRP $')),
      metroPrice: priceValue(at('Metro $')),
      baseTier: null,
      altBarcodes: [],
    },
  };
}

/** A supplier code in the owner layout: `0` is missing, API codes are zero-padded. */
function ownerSku(value: unknown, pad: boolean): string | null {
  return skuValue(normalizeSupplierCode(textValue(value), pad));
}

/** The entry an owner-layout row describes, or why it is skipped or rejected. */
function readOwnerRow(at: (name: string) => unknown): RowReading {
  const apiSku = ownerSku(at('API PDE'), true);
  const sigmaSku = ownerSku(at('Sigma PDE'), false);
  const ch2Sku = ownerSku(at('CH2 PDE'), false);
  const tokens = parseAliasTokens(textValue(at('Aliases')));
  if (tokens === null) return { error: 'Aliases is not a tuple of strings' };
  const codes = new Set(
    [textValue(at('API PDE')), apiSku, sigmaSku, ch2Sku].filter((c): c is string => c !== null),
  );
  const { primary, alternates } = chooseBarcodes(tokens, codes);
  if (primary === null) return { skip: 'No barcode in Aliases; row skipped' };
  const description = safeTextValue(at('Item Description'));
  const brandName = safeTextValue(at('Brand'));
  if (!description || !brandName) return { error: 'Item description and brand are required' };

  const rrp = priceValue(at('Price'));
  const tier = tierFromFlags(
    isFlagOn(textValue(at('500-list'))),
    isFlagOn(textValue(at('5000-list'))),
  );
  return {
    warnings: rrp === null ? ['No price; stored but not listed'] : [],
    entry: {
      barcode: primary,
      description,
      apiSku,
      sigmaSku,
      ch2Sku,
      brandName,
      manufacturerName: null,
      category: safeTextValue(at('Department Description')),
      subCategory: safeTextValue(at('Category Description')),
      rrp,
      metroPrice: null,
      baseTier: rrp === null ? null : tier,
      altBarcodes: alternates,
    },
  };
}

const LEGACY_LAYOUT: Layout = { required: REQUIRED_HEADERS, read: readLegacyRow };
const OWNER_LAYOUT: Layout = {
  required: ['Item Description', 'Brand', 'Aliases'],
  read: readOwnerRow,
};

interface ExistingEntry extends MasterCatalogueSeedEntry {
  retired: boolean;
}

interface ExistingEntryRow {
  barcode: string;
  description: string;
  api_sku: string | null;
  sigma_sku: string | null;
  ch2_sku: string | null;
  brand_name: string;
  manufacturer_name: string | null;
  category: string | null;
  sub_category: string | null;
  rrp: number | string | null;
  metro_price: number | string | null;
  base_tier: number | null;
  alt_barcodes: string[];
  retired: boolean;
}

function numberOrNull(value: number | string | null): number | null {
  return value == null ? null : Number(value);
}

async function loadExistingEntries(client: MigrationClient): Promise<ExistingEntry[]> {
  const result = await client.query(
    `SELECT barcode, description, api_sku, sigma_sku, ch2_sku, brand_name, manufacturer_name,
            category, sub_category, rrp, metro_price, base_tier, alt_barcodes,
            retired_at IS NOT NULL AS retired
     FROM master_catalogue_entries`,
  );
  return (result.rows as ExistingEntryRow[]).map((row) => ({
    barcode: row.barcode,
    description: row.description,
    apiSku: row.api_sku,
    sigmaSku: row.sigma_sku,
    ch2Sku: row.ch2_sku,
    brandName: row.brand_name,
    manufacturerName: row.manufacturer_name,
    category: row.category,
    subCategory: row.sub_category,
    rrp: numberOrNull(row.rrp),
    metroPrice: numberOrNull(row.metro_price),
    baseTier: numberOrNull(row.base_tier),
    altBarcodes: row.alt_barcodes,
    retired: row.retired,
  }));
}

function entryMatches(existing: MasterCatalogueSeedEntry, expected: MasterCatalogueSeedEntry) {
  return (
    existing.description === expected.description &&
    existing.brandName === expected.brandName &&
    existing.altBarcodes.join(',') === expected.altBarcodes.join(',') &&
    OPTIONAL_FIELDS.every((field) => existing[field] === expected[field])
  );
}

/** Optional fields where `existing` holds a value and the workbook entry holds none. */
function blankedFieldsOf(
  existing: MasterCatalogueSeedEntry,
  entry: MasterCatalogueSeedEntry,
): OptionalField[] {
  return OPTIONAL_FIELDS.filter((field) => existing[field] != null && entry[field] == null);
}

interface SeedPlan {
  result: MasterCatalogueSeedResult;
  /** Entries to insert, update, or reinstate — everything except unchanged rows. */
  toUpsert: MasterCatalogueSeedEntry[];
  activeBefore: number;
  /** Workbook entries whose barcode is already in the catalogue, retired or not. */
  matchedEntries: number;
}

type SeedAction = 'inserted' | 'reinstated' | 'unchanged' | 'updated';

function classify(current: ExistingEntry | undefined, entry: MasterCatalogueSeedEntry): SeedAction {
  if (!current) return 'inserted';
  if (current.retired) return 'reinstated';
  return entryMatches(current, entry) ? 'unchanged' : 'updated';
}

/**
 * Refuses to plan against stored barcodes that are not in the form this
 * seeder writes. Workbook barcodes are formula-escaped on the way in, so a
 * legacy row stored raw as `-123` would not match the workbook's `'-123`: the
 * run would insert a second entry for the same product and retire the
 * original. Normalising such a row is a decision about live data, so it is
 * reported rather than guessed at.
 */
function assertCanonicalBarcodes(existing: ExistingEntry[]): void {
  const raw = existing
    .map((entry) => entry.barcode)
    .filter((barcode) => escapeSpreadsheetFormula(barcode) !== barcode);
  if (raw.length > 0) {
    throw new Error(
      `${raw.length} stored barcode(s) are not formula-escaped and would not match the workbook: ` +
        `${raw.slice(0, 10).join(', ')}${raw.length > 10 ? ', …' : ''}. ` +
        `Prefix each with an apostrophe in master_catalogue_entries before seeding.`,
    );
  }
}

function countTiers(entries: MasterCatalogueSeedEntry[]): BaseTierCounts {
  const count = (tier: number | null) => entries.filter((e) => e.baseTier === tier).length;
  return { free: count(1), starter: count(2), professional: count(3), unlisted: count(null) };
}

function planSeed(parsed: MasterCatalogueParseResult, existing: ExistingEntry[]): SeedPlan {
  assertCanonicalBarcodes(existing);
  const workbookBarcodes = new Set(parsed.entries.map((entry) => entry.barcode));
  const existingByBarcode = new Map(existing.map((entry) => [entry.barcode, entry]));
  const retiredBarcodes = existing
    .filter((entry) => !entry.retired && !workbookBarcodes.has(entry.barcode))
    .map((entry) => entry.barcode)
    .sort();

  const result: MasterCatalogueSeedResult = {
    inserted: 0,
    updated: 0,
    unchanged: 0,
    retired: retiredBarcodes.length,
    reinstated: 0,
    skippedBlankRows: parsed.skipped,
    errorCount: parsed.errors.length,
    errors: [...parsed.errors],
    warnings: [...parsed.warnings],
    tierCounts: countTiers(parsed.entries),
    retiredBarcodes,
    blankedEntries: 0,
    blankedFields: {},
    dryRun: true,
    seedRunVersion: null,
  };

  const toUpsert: MasterCatalogueSeedEntry[] = [];
  let matchedEntries = 0;
  for (const entry of parsed.entries) {
    const current = existingByBarcode.get(entry.barcode);
    const action = classify(current, entry);
    result[action] += 1;
    if (action !== 'unchanged') toUpsert.push(entry);
    if (!current) continue;

    matchedEntries += 1;
    const blanked = blankedFieldsOf(current, entry);
    if (blanked.length > 0) result.blankedEntries += 1;
    for (const field of blanked) {
      result.blankedFields[field] = (result.blankedFields[field] ?? 0) + 1;
    }
  }

  return {
    result,
    toUpsert,
    activeBefore: existing.filter((entry) => !entry.retired).length,
    matchedEntries,
  };
}

/** True when `count` is more than `threshold` of a non-empty `total`. */
function exceedsShare(count: number, total: number, threshold: number): boolean {
  return total > 0 && count / total > threshold;
}

/** Refuses a plan that retires or blanks more than the threshold without confirmation. */
function assertWithinThresholds(
  plan: SeedPlan,
  options: MasterCatalogueSeedOptions,
  threshold: number,
): void {
  const { result, activeBefore, matchedEntries } = plan;
  if (
    options.confirmRetirements !== true &&
    exceedsShare(result.retired, activeBefore, threshold)
  ) {
    throw new RetirementThresholdExceeded(
      result.retired,
      activeBefore,
      result.retired / activeBefore,
      threshold,
    );
  }
  if (
    options.confirmBlankedFields !== true &&
    exceedsShare(result.blankedEntries, matchedEntries, threshold)
  ) {
    throw new BlankingThresholdExceeded(
      result.blankedEntries,
      matchedEntries,
      result.blankedEntries / matchedEntries,
      threshold,
      result.blankedFields,
    );
  }
}

const UPSERT_SQL = `
  INSERT INTO master_catalogue_entries
    (barcode, description, api_sku, sigma_sku, ch2_sku, brand_name, manufacturer_name,
     category, sub_category, rrp, metro_price, base_tier, alt_barcodes, retired_at, updated_at)
  SELECT e.barcode, e.description, e."apiSku", e."sigmaSku", e."ch2Sku", e."brandName",
         e."manufacturerName", e.category, e."subCategory", e.rrp, e."metroPrice", e."baseTier",
         ARRAY(SELECT jsonb_array_elements_text(e."altBarcodes")), NULL, NOW()
  FROM jsonb_to_recordset($1::jsonb) AS e(
    barcode text, description text, "apiSku" text, "sigmaSku" text, "ch2Sku" text,
    "brandName" text, "manufacturerName" text, category text, "subCategory" text,
    rrp double precision, "metroPrice" double precision, "baseTier" smallint,
    "altBarcodes" jsonb
  )
  ON CONFLICT (barcode) DO UPDATE SET
    description = EXCLUDED.description,
    api_sku = EXCLUDED.api_sku,
    sigma_sku = EXCLUDED.sigma_sku,
    ch2_sku = EXCLUDED.ch2_sku,
    brand_name = EXCLUDED.brand_name,
    manufacturer_name = EXCLUDED.manufacturer_name,
    category = EXCLUDED.category,
    sub_category = EXCLUDED.sub_category,
    rrp = EXCLUDED.rrp,
    metro_price = EXCLUDED.metro_price,
    base_tier = EXCLUDED.base_tier,
    alt_barcodes = EXCLUDED.alt_barcodes,
    retired_at = NULL,
    updated_at = NOW()`;

async function applySeed(
  client: MigrationClient,
  parsed: MasterCatalogueParseResult,
  options: MasterCatalogueSeedOptions,
  threshold: number,
): Promise<MasterCatalogueSeedResult> {
  // Blocks a second seeder for the length of the transaction and leaves
  // readers alone, so the snapshot the counts are computed from is the one the
  // writes land on.
  await client.query('LOCK TABLE master_catalogue_entries IN SHARE ROW EXCLUSIVE MODE');
  const plan = planSeed(parsed, await loadExistingEntries(client));
  assertWithinThresholds(plan, options, threshold);
  const { result, toUpsert } = plan;

  for (let offset = 0; offset < toUpsert.length; offset += UPSERT_BATCH_SIZE) {
    const batch = toUpsert.slice(offset, offset + UPSERT_BATCH_SIZE);
    await client.query(UPSERT_SQL, [JSON.stringify(batch)]);
  }

  const seededAt = (options.now ?? new Date()).toISOString();
  if (result.retiredBarcodes.length > 0) {
    await client.query(
      `UPDATE master_catalogue_entries
       SET retired_at = $1::timestamptz, base_tier = NULL, updated_at = NOW()
       WHERE retired_at IS NULL
         AND barcode IN (SELECT jsonb_array_elements_text($2::jsonb))`,
      [seededAt, JSON.stringify(result.retiredBarcodes)],
    );
  }

  const run = await client.query(
    `INSERT INTO catalogue_seed_runs
       (version, seeded_at, source_file_name, inserted, updated, unchanged, retired, reinstated,
        error_count)
     SELECT COALESCE(MAX(version), 0) + 1, $1::timestamptz, $2, $3, $4, $5, $6, $7, 0
     FROM catalogue_seed_runs
     RETURNING version`,
    [
      seededAt,
      options.sourceFileName,
      result.inserted,
      result.updated,
      result.unchanged,
      result.retired,
      result.reinstated,
    ],
  );

  return {
    ...result,
    dryRun: false,
    seedRunVersion: Number((run.rows[0] as { version: number | string }).version),
  };
}

/**
 * Seeds the master catalogue from parsed workbook rows.
 *
 * A dry run, and any run whose workbook has validation errors, only reads. A
 * live run is one transaction: either the catalogue changes and its
 * `catalogue_seed_runs` row are both committed, or neither is.
 */
export async function seedMasterCatalogue(
  client: MigrationClient,
  parsed: MasterCatalogueParseResult,
  options: MasterCatalogueSeedOptions,
): Promise<MasterCatalogueSeedResult> {
  const threshold = options.retirementThreshold ?? DEFAULT_RETIREMENT_THRESHOLD;

  if (options.dryRun === true || parsed.errors.length > 0) {
    const { result } = planSeed(parsed, await loadExistingEntries(client));
    if (options.dryRun === true) return result;
    throw new CatalogueSeedValidationError(result);
  }

  return inTransaction(client, () => applySeed(client, parsed, options, threshold));
}

/** Runs `work` between BEGIN and COMMIT, rolling back and rethrowing if it fails. */
async function inTransaction<T>(client: MigrationClient, work: () => Promise<T>): Promise<T> {
  await client.query('BEGIN');
  try {
    const value = await work();
    await client.query('COMMIT');
    return value;
  } catch (error) {
    try {
      await client.query('ROLLBACK');
    } catch (rollbackError) {
      throw new MigrationExecutionError('Catalogue seed failed and rollback also failed', [
        error,
        rollbackError,
      ]);
    }
    throw error;
  }
}
