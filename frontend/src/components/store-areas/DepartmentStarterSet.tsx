import { useCallback, useEffect, useState } from 'react';
import {
  MAX_DEPARTMENT_NAME_LENGTH,
  type CreateDepartmentsResult,
  type DepartmentTemplate,
} from '@shared/store-area-templates';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../ui/dialog';
import { apiService } from '../../lib/api.service';
import { useFreshApiToken } from '../../hooks/useFreshApiToken';

interface DepartmentStarterSetProps {
  token: string | null;
  /** Called after departments were created, so the page can reload its areas. */
  onCreated?: () => void;
}

interface Row {
  id: number;
  name: string;
  /** Base-list entries in the department; null for a name the store added. */
  count: number | null;
  checked: boolean;
}

function errorMessage(err: unknown, fallback: string): string {
  return err instanceof Error ? err.message : fallback;
}

function toRows(departments: DepartmentTemplate[]): Row[] {
  return departments.map((department, id) => ({
    id,
    name: department.name,
    count: department.count,
    checked: true,
  }));
}

function chosenNames(rows: Row[]): string[] {
  return rows.filter((row) => row.checked && row.name.trim() !== '').map((row) => row.name.trim());
}

function resultSummary(result: CreateDepartmentsResult): string {
  const created = `Created ${result.created.length} ${
    result.created.length === 1 ? 'department' : 'departments'
  }.`;
  if (result.skipped.length === 0) return created;
  return `${created} Skipped (already exist): ${result.skipped.join(', ')}.`;
}

/** Loads the templates once; rows are `null` until they arrive (or the load fails). */
function useTemplateRows(token: string | null) {
  const getFreshApiToken = useFreshApiToken(token);
  const [rows, setRows] = useState<Row[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        const authToken = await getFreshApiToken('department-templates');
        const data = await apiService.get<{ departments: DepartmentTemplate[] }>(
          '/store-areas/department-templates',
          authToken,
        );
        if (!cancelled) setRows(toRows(data.departments));
      } catch (err: unknown) {
        if (!cancelled)
          setLoadError(errorMessage(err, 'Could not load the base list departments.'));
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [getFreshApiToken]);

  return { rows, setRows, loadError, getFreshApiToken };
}

function useChecklist(token: string | null, onCreated?: () => void) {
  const { rows, setRows, loadError, getFreshApiToken } = useTemplateRows(token);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<CreateDepartmentsResult | null>(null);

  const update = useCallback(
    (id: number, patch: Partial<Row>) =>
      setRows((current) =>
        current === null
          ? current
          : current.map((row) => (row.id === id ? { ...row, ...patch } : row)),
      ),
    [setRows],
  );

  const add = useCallback(
    (name: string) =>
      setRows((current) => {
        const list = current ?? [];
        const id = list.reduce((max, row) => Math.max(max, row.id + 1), 0);
        return [...list, { id, name, count: null, checked: true }];
      }),
    [setRows],
  );

  const confirm = useCallback(async () => {
    if (rows === null) return;
    setBusy(true);
    setError(null);
    try {
      const authToken = await getFreshApiToken('department-templates-create');
      const created = await apiService.post<CreateDepartmentsResult>(
        '/store-areas/from-templates',
        { names: chosenNames(rows) },
        authToken,
      );
      setResult(created);
      onCreated?.();
    } catch (err: unknown) {
      setError(errorMessage(err, 'Could not create the departments.'));
    } finally {
      setBusy(false);
    }
  }, [rows, getFreshApiToken, onCreated]);

  return { rows, loadError, busy, error, result, update, add, confirm };
}

function ChecklistRow({
  row,
  onChange,
}: {
  row: Row;
  onChange: (id: number, patch: Partial<Row>) => void;
}) {
  return (
    <li className="flex items-center gap-2">
      <input
        type="checkbox"
        aria-label={`Include ${row.name || 'department'}`}
        checked={row.checked}
        onChange={(event) => onChange(row.id, { checked: event.target.checked })}
        className="size-5"
      />
      <Input
        aria-label={`Department name ${row.id + 1}`}
        value={row.name}
        maxLength={MAX_DEPARTMENT_NAME_LENGTH}
        onChange={(event) => onChange(row.id, { name: event.target.value })}
      />
      {row.count === null ? null : (
        <span className="whitespace-nowrap text-xs text-semantic-text-secondary">
          {row.count} products
        </span>
      )}
    </li>
  );
}

function AddDepartment({ onAdd }: { onAdd: (name: string) => void }) {
  const [name, setName] = useState('');
  const submit = () => {
    if (name.trim() === '') return;
    onAdd(name.trim());
    setName('');
  };
  return (
    <div className="flex items-center gap-2">
      <Input
        aria-label="New department name"
        value={name}
        maxLength={MAX_DEPARTMENT_NAME_LENGTH}
        onChange={(event) => setName(event.target.value)}
      />
      <Button type="button" variant="outline" onClick={submit}>
        Add department
      </Button>
    </div>
  );
}

function ChecklistBody({ checklist }: { checklist: ReturnType<typeof useChecklist> }) {
  const { rows, loadError, update, add } = checklist;
  if (loadError) return <p role="alert">{loadError}</p>;
  if (rows === null) return <p role="status">Loading departments…</p>;
  return (
    <div className="max-h-[60vh] space-y-3 overflow-y-auto">
      {rows.length === 0 ? <p>The base list has no departments for your plan yet.</p> : null}
      <ul className="space-y-2">
        {rows.map((row) => (
          <ChecklistRow key={row.id} row={row} onChange={update} />
        ))}
      </ul>
      <AddDepartment onAdd={add} />
    </div>
  );
}

function ChecklistFeedback({
  error,
  result,
}: {
  error: string | null;
  result: CreateDepartmentsResult | null;
}) {
  return (
    <>
      {error ? (
        <p role="alert" className="text-sm text-semantic-critical">
          {error}
        </p>
      ) : null}
      {result ? <p role="status">{resultSummary(result)}</p> : null}
    </>
  );
}

function ChecklistDialog({
  token,
  onCreated,
  onClose,
}: DepartmentStarterSetProps & { onClose: () => void }) {
  const checklist = useChecklist(token, onCreated);
  const { rows, busy, error, result, confirm } = checklist;
  const canConfirm = rows !== null && chosenNames(rows).length > 0 && !busy && result === null;

  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Start from base list departments</DialogTitle>
          <DialogDescription>
            Rename, untick or add departments, then create them. Add bays afterwards with the form
            on this page. Departments you already have are skipped.
          </DialogDescription>
        </DialogHeader>
        <ChecklistBody checklist={checklist} />
        <ChecklistFeedback error={error} result={result} />
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            {result ? 'Done' : 'Cancel'}
          </Button>
          <Button type="button" disabled={!canConfirm} onClick={() => void confirm()}>
            Create departments
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/**
 * Optional setup action on the store-areas page: offers the base list's
 * departments as an editable checklist and creates the confirmed ones as
 * top-level store areas.
 */
export function DepartmentStarterSet({ token, onCreated }: DepartmentStarterSetProps) {
  const [open, setOpen] = useState(false);
  return (
    <section aria-label="Department starter set" className="space-y-2 border-b pb-4">
      <p className="text-sm text-semantic-text-secondary">
        New here? Start from the departments in the base list, then add bays to each.
      </p>
      <Button type="button" variant="outline" onClick={() => setOpen(true)}>
        Start from base list departments
      </Button>
      {open ? (
        <ChecklistDialog token={token} onCreated={onCreated} onClose={() => setOpen(false)} />
      ) : null}
    </section>
  );
}

export default DepartmentStarterSet;
