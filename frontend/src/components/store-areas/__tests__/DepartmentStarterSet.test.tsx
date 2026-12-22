import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { DepartmentStarterSet } from '../DepartmentStarterSet';
import { apiService } from '../../../lib/api.service';

vi.mock('../../../hooks/useFreshApiToken', () => {
  const getToken = vi.fn().mockResolvedValue('fresh-token');
  return { useFreshApiToken: () => getToken };
});

vi.mock('../../../lib/api.service', () => ({
  apiService: { get: vi.fn(), post: vi.fn() },
}));

const departments = [
  { name: 'Cold and flu', count: 12 },
  { name: 'Vitamins', count: 30 },
];

const openDialog = async () => {
  fireEvent.click(screen.getByRole('button', { name: 'Start from base list departments' }));
  await screen.findByDisplayValue('Cold and flu');
};

const confirm = () => fireEvent.click(screen.getByRole('button', { name: 'Create departments' }));

describe('DepartmentStarterSet', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(apiService.get).mockResolvedValue({ departments });
    vi.mocked(apiService.post).mockResolvedValue({ created: [], skipped: [] });
  });

  it('lists the base list departments as a checklist when opened', async () => {
    render(<DepartmentStarterSet token="t" />);
    await openDialog();

    expect(apiService.get).toHaveBeenCalledWith('/store-areas/department-templates', 'fresh-token');
    expect(screen.getByDisplayValue('Vitamins')).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: 'Include Cold and flu' })).toBeChecked();
  });

  it('creates the renamed names, leaves out the unticked and added ones go in', async () => {
    vi.mocked(apiService.post).mockResolvedValue({
      created: ['Cough and cold', 'Skin'],
      skipped: [],
    });
    const onCreated = vi.fn();
    render(<DepartmentStarterSet token="t" onCreated={onCreated} />);
    await openDialog();

    fireEvent.change(screen.getByDisplayValue('Cold and flu'), {
      target: { value: '  Cough and cold ' },
    });
    fireEvent.click(screen.getByRole('checkbox', { name: 'Include Vitamins' }));
    fireEvent.change(screen.getByLabelText('New department name'), { target: { value: 'Skin' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add department' }));
    confirm();

    await waitFor(() => expect(onCreated).toHaveBeenCalledTimes(1));
    expect(apiService.post).toHaveBeenCalledWith(
      '/store-areas/from-templates',
      { names: ['Cough and cold', 'Skin'] },
      'fresh-token',
    );
    expect(await screen.findByRole('status')).toHaveTextContent('Created 2 departments.');
  });

  it('reports the names that were skipped', async () => {
    vi.mocked(apiService.post).mockResolvedValue({
      created: ['Vitamins'],
      skipped: ['Cold and flu'],
    });
    render(<DepartmentStarterSet token="t" />);
    await openDialog();

    confirm();

    const summary = await screen.findByRole('status');
    expect(summary).toHaveTextContent('Created 1 department.');
    expect(summary).toHaveTextContent('Skipped (already exist): Cold and flu.');
  });

  it('cannot confirm with every department unticked', async () => {
    render(<DepartmentStarterSet token="t" />);
    await openDialog();

    fireEvent.click(screen.getByRole('checkbox', { name: 'Include Cold and flu' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Include Vitamins' }));

    expect(screen.getByRole('button', { name: 'Create departments' })).toBeDisabled();
  });

  it('shows the error when creating fails', async () => {
    vi.mocked(apiService.post).mockRejectedValue(new Error('Department names cannot be blank'));
    render(<DepartmentStarterSet token="t" />);
    await openDialog();

    confirm();

    expect(await screen.findByRole('alert')).toHaveTextContent('Department names cannot be blank');
  });

  it('shows the error when the departments cannot be loaded', async () => {
    vi.mocked(apiService.get).mockRejectedValue(new Error('Forbidden'));
    render(<DepartmentStarterSet token="t" />);

    fireEvent.click(screen.getByRole('button', { name: 'Start from base list departments' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Forbidden');
  });
});
