import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ProductsPage, isEstimatedCost } from '../ProductsPage';
import { apiService } from '../../lib/api.service';

vi.mock('../../hooks/useFreshApiToken', () => {
  const getToken = vi.fn().mockResolvedValue('fresh-token');
  return { useFreshApiToken: () => getToken };
});

vi.mock('../../lib/api.service', () => ({
  apiService: { get: vi.fn(), put: vi.fn(), post: vi.fn() },
}));

const imported = {
  id: 1,
  name: 'Panadol 20s',
  barcode: '9300000000011',
  sku: 'SKU1',
  costPrice: '6.50',
  baseListCostPrice: '6.50',
};
const own = {
  id: 2,
  name: 'Own Product',
  barcode: null,
  sku: 'SKU2',
  costPrice: 3,
  baseListCostPrice: null,
};

async function editCost(value: string) {
  fireEvent.click(await screen.findByRole('button', { name: 'Edit cost of Panadol 20s' }));
  fireEvent.change(screen.getByLabelText('Cost of Panadol 20s'), { target: { value } });
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
}

describe('isEstimatedCost', () => {
  it('is true only while the cost equals the imported base-list cost', () => {
    expect(isEstimatedCost(imported)).toBe(true);
    expect(isEstimatedCost({ ...imported, costPrice: 7 })).toBe(false);
    expect(isEstimatedCost(own)).toBe(false);
  });
});

describe('ProductsPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(apiService.put).mockResolvedValue({});
  });

  it('lists products and marks only base-list costs as estimated', async () => {
    vi.mocked(apiService.get).mockResolvedValue({ products: [imported, own], total: 2 });
    render(<ProductsPage token="t" />);

    const items = await screen.findAllByRole('listitem');
    expect(items).toHaveLength(2);
    expect(within(items[0]).getByText('Estimated')).toBeInTheDocument();
    expect(within(items[0]).getByText('$6.50')).toBeInTheDocument();
    expect(within(items[1]).queryByText('Estimated')).not.toBeInTheDocument();
  });

  it('removes the marker once the store edits the cost', async () => {
    vi.mocked(apiService.get).mockResolvedValue({ products: [imported], total: 1 });
    render(<ProductsPage token="t" />);

    await editCost('7.25');

    await waitFor(() => expect(screen.queryByText('Estimated')).not.toBeInTheDocument());
    expect(apiService.put).toHaveBeenCalledWith('/products/1', { costPrice: 7.25 }, 'fresh-token');
    expect(screen.getByText('$7.25')).toBeInTheDocument();
  });

  it('says when only the first page of products is shown', async () => {
    vi.mocked(apiService.get).mockResolvedValue({ products: [imported], total: 500 });
    render(<ProductsPage token="t" />);

    expect(await screen.findByText(/Showing the first 1 of 500 products/)).toBeInTheDocument();
  });

  it('keeps the marker and shows an error when the cost is invalid', async () => {
    vi.mocked(apiService.get).mockResolvedValue({ products: [imported], total: 1 });
    render(<ProductsPage token="t" />);

    await editCost('abc');

    expect(await screen.findByRole('alert')).toHaveTextContent('Enter a cost');
    expect(apiService.put).not.toHaveBeenCalled();
    expect(screen.getByText('Estimated')).toBeInTheDocument();
  });

  it('shows the empty state when the store has no products', async () => {
    vi.mocked(apiService.get).mockResolvedValue({ products: [], total: 0 });
    render(<ProductsPage token="t" />);

    expect(await screen.findByText(/no products yet/i)).toBeInTheDocument();
  });

  it('offers the base-list top-up and reloads the list after it', async () => {
    vi.mocked(apiService.get).mockImplementation(async (path: string) =>
      path === '/base-list/status'
        ? { supplier: 'SIGMA', overPlan: false }
        : { products: [imported], total: 1 },
    );
    vi.mocked(apiService.post).mockResolvedValue({ imported: 1, limitReached: false });
    render(<ProductsPage token="t" />);

    await screen.findAllByRole('listitem');
    fireEvent.click(await screen.findByRole('button', { name: 'Add more from the base list' }));

    await screen.findByRole('status');
    const listCalls = () =>
      vi.mocked(apiService.get).mock.calls.filter(([path]) => String(path).startsWith('/products'));
    await waitFor(() => expect(listCalls()).toHaveLength(2));
  });

  it('shows an error when the list cannot be loaded', async () => {
    vi.mocked(apiService.get).mockRejectedValue(new Error('boom'));
    render(<ProductsPage token="t" />);

    expect(await screen.findByRole('alert')).toHaveTextContent('boom');
  });
});
