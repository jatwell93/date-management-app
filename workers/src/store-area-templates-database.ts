import type { NeonQueryFunction } from '@neondatabase/serverless';
import type {
  CreateDepartmentsResult,
  DepartmentTemplate,
} from '../../shared/domain/store-area-templates';

export interface StoreAreaTemplatesDatabase {
  /** Departments of the active base list within `tierLevel`, with entry counts. */
  listDepartmentTemplates(tierLevel: number): Promise<DepartmentTemplate[]>;
  /** Create top-level departments, skipping names the organization already has. */
  createDepartmentsFromTemplates(
    organizationId: string,
    names: string[],
  ): Promise<CreateDepartmentsResult>;
}

/** Split the request into created and skipped, keeping request order and repeats. */
function splitCreated(names: string[], insertedNames: string[]): CreateDepartmentsResult {
  const remaining = new Map<string, number>();
  for (const name of insertedNames) remaining.set(name, (remaining.get(name) ?? 0) + 1);
  const created: string[] = [];
  const skipped: string[] = [];
  for (const name of names) {
    const left = remaining.get(name) ?? 0;
    if (left > 0) {
      remaining.set(name, left - 1);
      created.push(name);
    } else {
      skipped.push(name);
    }
  }
  return { created, skipped };
}

export function createStoreAreaTemplatesDatabase(
  sql: NeonQueryFunction<false, false>,
): StoreAreaTemplatesDatabase {
  return {
    async listDepartmentTemplates(tierLevel) {
      const rows = (await sql`
        SELECT TRIM(category) AS name, COUNT(*)::int AS count
        FROM master_catalogue_entries
        WHERE retired_at IS NULL
          AND base_tier IS NOT NULL
          AND base_tier <= ${tierLevel}
          AND category IS NOT NULL
          AND TRIM(category) <> ''
        GROUP BY TRIM(category)
        ORDER BY TRIM(category)
      `) as Array<Record<string, unknown>>;
      return rows.map((row) => ({ name: String(row.name), count: Number(row.count ?? 0) }));
    },

    /**
     * One INSERT ... SELECT. Names compare as `lower(trim(name))` among the
     * organization's top-level areas (the unique index does not stop duplicates
     * when `sub_department` is NULL), and a name repeated in the request keeps
     * its first spelling. Two simultaneous confirms can still both insert; the
     * store can delete the extra (design decision 7).
     */
    async createDepartmentsFromTemplates(organizationId, names) {
      const rows = (await sql`
        WITH requested AS (
          SELECT DISTINCT ON (LOWER(t.name)) t.name, t.ord
          FROM unnest(${names}::text[]) WITH ORDINALITY AS t(name, ord)
          ORDER BY LOWER(t.name), t.ord
        )
        INSERT INTO store_areas (organization_id, name, parent_id, created_at, updated_at)
        SELECT ${organizationId}, r.name, NULL, NOW(), NOW()
        FROM requested r
        WHERE NOT EXISTS (
          SELECT 1 FROM store_areas s
          WHERE s.organization_id = ${organizationId}
            AND s.parent_id IS NULL
            AND LOWER(TRIM(s.name)) = LOWER(r.name)
        )
        ORDER BY r.ord
        RETURNING name
      `) as Array<Record<string, unknown>>;
      return splitCreated(
        names,
        rows.map((row) => String(row.name)),
      );
    },
  };
}
