import React from 'react';
import {
  ColumnDef,
  flexRender,
  getCoreRowModel,
  getPaginationRowModel,
  getSortedRowModel,
  getFilteredRowModel,
  useReactTable,
  SortingState,
  PaginationState,
  FilterFn,
} from '@tanstack/react-table';
import { cn } from '../../lib/utils';

import { Button } from './button';
import { Input } from './input';

interface DataTableProps<TData, TValue> {
  columns: ColumnDef<TData, TValue>[];
  data: TData[];
  searchKey?: string;
  pagination?: boolean;
  sorting?: boolean;
  filtering?: boolean;
  /** Filters applied outside the table (e.g. a location select); a change returns to page 1. */
  pageResetKey?: string;
}

// Global filter function
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- FilterFn must be generic across all TData types
const fuzzyFilter: FilterFn<any> = (row, columnId, filterValue) => {
  const searchTerms = filterValue?.toLowerCase().split(/\s+/) || [];
  const cellValue = String(row.getValue(columnId)).toLowerCase();

  return searchTerms.every((term: string) => cellValue.includes(term));
};

export function DataTable<TData, TValue>({
  columns,
  data,
  searchKey: _searchKey = 'id',
  pagination = true,
  sorting = true,
  filtering = true,
  pageResetKey,
}: DataTableProps<TData, TValue>) {
  const [sortingState, setSortingState] = React.useState<SortingState>([]);
  const [globalFilter, setGlobalFilter] = React.useState('');
  const [paginationState, setPaginationState] = React.useState<PaginationState>({
    pageIndex: 0,
    pageSize: 10,
  });

  // Adjusted during render (not in an effect) so the new filter never paints a stale page.
  const [lastPageResetKey, setLastPageResetKey] = React.useState(pageResetKey);
  if (pageResetKey !== lastPageResetKey) {
    setLastPageResetKey(pageResetKey);
    setPaginationState((current) => ({ ...current, pageIndex: 0 }));
  }

  const goToFirstPage = React.useCallback(
    () => setPaginationState((current) => ({ ...current, pageIndex: 0 })),
    [],
  );
  const handleSortingChange = React.useCallback<React.Dispatch<React.SetStateAction<SortingState>>>(
    (updater) => {
      setSortingState(updater);
      goToFirstPage();
    },
    [goToFirstPage],
  );
  const handleGlobalFilterChange = React.useCallback(
    (value: string) => {
      setGlobalFilter(value);
      goToFirstPage();
    },
    [goToFirstPage],
  );

  // eslint-disable-next-line react-hooks/incompatible-library -- @tanstack/react-table is intentionally used here; React Compiler simply skips optimizing this component
  const table = useReactTable({
    data,
    columns,
    state: {
      sorting: sortingState,
      globalFilter,
      pagination: paginationState,
    },
    // Editing a row replaces `data`; the default reset would jump the user back to page 1
    // (and drop focus from the row they just saved). Sort and search still go to page 1.
    autoResetPageIndex: false,
    onSortingChange: handleSortingChange,
    onGlobalFilterChange: handleGlobalFilterChange,
    onPaginationChange: setPaginationState,
    globalFilterFn: fuzzyFilter,
    getCoreRowModel: getCoreRowModel(),
    getPaginationRowModel: pagination ? getPaginationRowModel() : undefined,
    getSortedRowModel: sorting ? getSortedRowModel() : undefined,
    getFilteredRowModel: filtering ? getFilteredRowModel() : undefined,
  });

  // With the auto reset off, deleting the last row of the last page would leave an empty page.
  const pageCount = table.getPageCount();
  React.useEffect(() => {
    if (pageCount > 0 && paginationState.pageIndex >= pageCount) {
      setPaginationState((current) => ({ ...current, pageIndex: pageCount - 1 }));
    }
  }, [pageCount, paginationState.pageIndex]);

  return (
    <div className="relative w-full space-y-4 overflow-x-auto">
      {filtering && (
        <div className="flex items-center py-4">
          <Input
            placeholder="Search all columns..."
            value={globalFilter ?? ''}
            onChange={(event) => handleGlobalFilterChange(event.target.value)}
            className="max-w-sm"
          />
        </div>
      )}
      <div className="rounded-md border:none">
        <table className="w-full">
          <thead>
            {table.getHeaderGroups().map((headerGroup) => (
              <tr key={headerGroup.id}>
                {headerGroup.headers.map((header) => {
                  return (
                    <th
                      key={header.id}
                      className={cn(
                        'h-12 px-4 text-left align-middle font-medium text-semantic-text-secondary [&:has([role=checkbox])]:pr-0 min-w-[120px] first:min-w-[100px] last:min-w-[140px]',
                        header.column.getCanSort() && 'cursor-pointer select-none',
                      )}
                      onClick={header.column.getToggleSortingHandler()}
                    >
                      {header.isPlaceholder
                        ? null
                        : flexRender(header.column.columnDef.header, header.getContext())}
                      {{
                        asc: ' 🔼',
                        desc: ' 🔽',
                      }[header.column.getIsSorted() as string] ?? null}
                    </th>
                  );
                })}
              </tr>
            ))}
          </thead>
          <tbody>
            {table.getRowModel().rows?.length ? (
              table.getRowModel().rows.map((row) => (
                <tr
                  key={row.id}
                  className="border-t transition-colors hover:bg-semantic-surface-2 data-[state=selected]:bg-semantic-surface-3"
                >
                  {row.getVisibleCells().map((cell) => (
                    <td
                      key={cell.id}
                      className="p-4 align-middle [&:has([role=checkbox])]:pr-0 min-w-[120px] first:min-w-[100px] last:min-w-[140px]"
                    >
                      {flexRender(cell.column.columnDef.cell, cell.getContext())}
                    </td>
                  ))}
                </tr>
              ))
            ) : (
              <tr>
                <td colSpan={columns.length} className="h-24 text-center align-middle">
                  No results.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {pagination && (
        <div className="flex items-center justify-between gap-2 py-4 overflow-x-auto">
          <div className="flex-1 text-sm text-semantic-text-secondary">
            Showing{' '}
            {table.getState().pagination.pageIndex * table.getState().pagination.pageSize + 1} to{' '}
            {Math.min(
              (table.getState().pagination.pageIndex + 1) * table.getState().pagination.pageSize,
              table.getFilteredRowModel().rows.length,
            )}{' '}
            of {table.getFilteredRowModel().rows.length} entries
          </div>
          <div className="flex items-center gap-2 overflow-x-auto">
            <Button
              variant="outline"
              size="sm"
              onClick={() => table.previousPage()}
              disabled={!table.getCanPreviousPage()}
            >
              Previous
            </Button>
            <div className="flex items-center gap-1">
              {[...Array(table.getPageCount())].map((_, i) => (
                <Button
                  key={i}
                  variant={i === table.getState().pagination.pageIndex ? 'default' : 'outline'}
                  size="sm"
                  onClick={() => table.setPageIndex(i)}
                >
                  {i + 1}
                </Button>
              ))}
            </div>
            <Button
              variant="outline"
              size="sm"
              onClick={() => table.nextPage()}
              disabled={!table.getCanNextPage()}
            >
              Next
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
