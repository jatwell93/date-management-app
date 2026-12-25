import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ProductsPage, isEstimatedCost } from '../ProductsPage';
import { ApiError, apiService } from '../../lib/api.service';

vi.mock('../../hooks/useFreshApiToken', () => {
  const getToken = vi.fn().mockResolvedValue('fresh-token');
  return { useFreshApiToken: () => getToken };
});

vi.mock('../../lib/api.service', () => ({
  apiService: { get: vi.fn(), put: vi.fn(), post: vi.fn(), delete: vi.fn() },
  ApiError: class extends Error {
    constructor(
      message: string,
      readonly status: number,
    ) {
      super(message);
    }
  },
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

async function removePanadol() {
  fireEvent.click(await screen.findByRole('button', { name: 'Remove Panadol 20s' }));
  fireEvent.click(screen.getByRole('button', { name: 'Remove product' }));
}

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

  it('removes a product only after confirmation, then reloads the list', async () => {
    vi.mocked(apiService.get).mockResolvedValue({ products: [imported, own], total: 2 });
    vi.mocked(apiService.delete).mockResolvedValue({});
    render(<ProductsPage token="t" />);

    fireEvent.click(await screen.findByRole('button', { name: 'Remove Panadol 20s' }));
    expect(apiService.delete).not.toHaveBeenCalled();

    vi.mocked(apiService.get).mockResolvedValue({ products: [own], total: 1 });
    fireEvent.click(screen.getByRole('button', { name: 'Remove product' }));

    await waitFor(() => expect(screen.queryByText('Panadol 20s')).not.toBeInTheDocument());
    expect(apiService.delete).toHaveBeenCalledWith('/products/1', 'fresh-token');
  });

  it('says why a product with open entries cannot be removed and links to them', async () => {
    vi.mocked(apiService.get).mockResolvedValue({ products: [imported], total: 1 });
    vi.mocked(apiService.delete).mockRejectedValue(
      new ApiError('This product still has open expiry entries (2).', 409),
    );
    render(
      <MemoryRouter>
        <ProductsPage token="t" />
      </MemoryRouter>,
    );

    await removePanadol();

    expect(await screen.findByText(/open expiry entries \(2\)/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Expiry entries' })).toHaveAttribute(
      'href',
      '/expiry-entries',
    );
    expect(screen.getByText('Panadol 20s')).toBeInTheDocument();
  });

  it('searches on the server, so products past the first page can be removed', async () => {
    vi.mocked(apiService.get).mockResolvedValue({ products: [imported], total: 500 });
    render(<ProductsPage token="t" />);
    await screen.findByText('Panadol 20s');

    vi.mocked(apiService.get).mockResolvedValue({ products: [], total: 0 });
    fireEvent.change(screen.getByLabelText('Search products'), { target: { value: 'a & b' } });
    fireEvent.click(screen.getByRole('button', { name: 'Search' }));

    expect(await screen.findByText('No products match.')).toBeInTheDocument();
    expect(apiService.get).toHaveBeenCalledWith(
      '/products?limit=100&search=a%20%26%20b',
      'fresh-token',
    );

    vi.mocked(apiService.get).mockResolvedValue({ products: [imported], total: 500 });
    fireEvent.change(screen.getByLabelText('Search products'), { target: { value: '' } });

    expect(await screen.findByText('Panadol 20s')).toBeInTheDocument();
    expect(apiService.get).toHaveBeenLastCalledWith('/products?limit=100', 'fresh-token');
  });
});
