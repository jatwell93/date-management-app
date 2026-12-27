import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { ColumnDef } from '@tanstack/react-table';
import { DataTable } from '../ui/data-table';
import { Table } from '../ui/table';

type Row = { name: string };
const columns: ColumnDef<Row>[] = [{ accessorKey: 'name', header: 'Name' }];

describe('audit fixes', () => {
  it('gives the table container a named tab stop only when asked', () => {
    const { container, rerender } = render(<Table />);
    const scroller = () => container.querySelector('[data-slot="table-container"]');
    expect(scroller()).not.toHaveAttribute('tabindex');

    rerender(<Table scrollLabel="Losses" />);
    expect(screen.getByRole('region', { name: 'Losses' })).toHaveAttribute('tabindex', '0');
  });

  it('keeps absolutely positioned cell content inside the data table scroll box', () => {
    render(<DataTable columns={columns} data={[{ name: 'Row' }]} />);
    // Without `relative`, sr-only text in far columns widens the whole page.
    expect(screen.getByRole('table').closest('.overflow-x-auto')).toHaveClass('relative');
  });
});
