/**
 * Store-area starter set (openspec change `add-base-sku-list`, task 6.1): the
 * base list's departments offered as an editable checklist, then created as
 * top-level store areas.
 */

export const MAX_DEPARTMENT_NAME_LENGTH = 60;
export const MAX_DEPARTMENTS_PER_REQUEST = 200;

export interface DepartmentTemplate {
  name: string;
  /** Active base-list entries in this department within the tier allowance. */
  count: number;
}

export interface CreateDepartmentsResult {
  /** Names that became new departments, in request order. */
  created: string[];
  /**
   * Names left out because the store already has that department (or the request
   * repeats it). Names compare case-insensitively and ignore surrounding spaces,
   * so "produce" is skipped when the store has "Produce".
   */
  skipped: string[];
}

export type ParseDepartmentNamesResult =
  { ok: true; names: string[] } | { ok: false; error: string };

function checkName(value: unknown): { name: string } | { error: string } {
  if (typeof value !== 'string') return { error: 'names must be strings' };
  const name = value.trim();
  if (name.length === 0) return { error: 'Department names cannot be blank' };
  if (name.length > MAX_DEPARTMENT_NAME_LENGTH) {
    return {
      error: `Department names can be at most ${MAX_DEPARTMENT_NAME_LENGTH} characters`,
    };
  }
  return { name };
}

/** Validate `{ names }`: trims each name and rejects a blank or over-long one. */
export function parseDepartmentNamesBody(
  body: Record<string, unknown>,
): ParseDepartmentNamesResult {
  const raw = body.names;
  if (!Array.isArray(raw) || raw.length === 0) {
    return { ok: false, error: 'names must be a non-empty array' };
  }
  if (raw.length > MAX_DEPARTMENTS_PER_REQUEST) {
    return { ok: false, error: `At most ${MAX_DEPARTMENTS_PER_REQUEST} names per request` };
  }
  const names: string[] = [];
  for (const value of raw) {
    const checked = checkName(value);
    if ('error' in checked) return { ok: false, error: checked.error };
    names.push(checked.name);
  }
  return { ok: true, names };
}
