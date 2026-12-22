import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { BaseListStatus } from '@shared/base-list';
import { BaseListChooser, estimateImport } from '../BaseListChooser';
import { apiService } from '../../lib/api.service';

vi.mock('../../hooks/useFreshApiToken', () => {
  const getToken = vi.fn().mockResolvedValue('fresh-token');
  return { useFreshApiToken: () => getToken };
});

vi.mock('../../lib/api.service', () => ({
  apiService: { get: vi.fn(), post: vi.fn() },
}));

const status: BaseListStatus = {
  supplier: null,
  marginPct: null,
  adoptedAt: null,
  tier: 'free',
  tierLevel: 1,
  productCount: 0,
  skuLimit: 500,
  overPlan: false,
  priceUpdatesAvailable: 0,
  availableBySupplier: { API: 480, SIGMA: 620, CH2: 10 },
};

const renderChooser = (onAdopted = vi.fn()) =>
  render(
    <MemoryRouter>
      <BaseListChooser token="t" onAdopted={onAdopted} />
    </MemoryRouter>,
  );

const openForm = async () => {
  fireEvent.click(screen.getByRole('button', { name: 'Use the base list' }));
  await screen.findByLabelText('Supplier');
};

describe('BaseListChooser', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(apiService.get).mockResolvedValue(status);
  });

  it('offers both paths and sends "Upload my own" to the existing upload page', () => {
    renderChooser();

    expect(screen.getByRole('button', { name: 'Use the base list' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Upload my own' })).toHaveAttribute(
      'href',
      '/csv-upload',
    );
    expect(apiService.get).not.toHaveBeenCalled();
  });

  it('shows the supplier picker, the 35% default margin and a pre-import summary', async () => {
    renderChooser();
    await openForm();

    expect(screen.getByLabelText('Target margin (%)')).toHaveValue(35);
    expect(screen.getByText(/costs are estimates/i)).toBeInTheDocument();
    // Free plan holds 500 and API has 480 available.
    expect(screen.getByTestId('base-list-summary')).toHaveTextContent('480 products');

    fireEvent.change(screen.getByLabelText('Supplier'), { target: { value: 'SIGMA' } });
    expect(screen.getByTestId('base-list-summary')).toHaveTextContent(
      '500 products will be added from Sigma (120 more are over your plan limit)',
    );
  });

  it('rejects margins that are not plain decimal digits', async () => {
    renderChooser();
    await openForm();

    const button = screen.getByRole('button', { name: 'Add base list products' });
    for (const value of ['0x1F', '1e1']) {
      fireEvent.change(screen.getByLabelText('Target margin (%)'), { target: { value } });
      expect(button).toBeDisabled();
    }
    fireEvent.change(screen.getByLabelText('Target margin (%)'), { target: { value: '40' } });
    expect(button).toBeEnabled();
  });

  it('adopts with the chosen supplier and margin and reports the result', async () => {
    vi.mocked(apiService.post).mockResolvedValue({
      supplier: 'SIGMA',
      marginPct: 40,
      imported: 500,
      skippedNoSupplierSku: 7,
      skippedLimit: 120,
      limitReached: true,
    });
    const onAdopted = vi.fn();
    renderChooser(onAdopted);
    await openForm();

    fireEvent.change(screen.getByLabelText('Supplier'), { target: { value: 'SIGMA' } });
    fireEvent.change(screen.getByLabelText('Target margin (%)'), { target: { value: '40' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add base list products' }));

    await screen.findByText(/Added 500 products from Sigma/);
    expect(screen.getByRole('link', { name: 'View products' })).toHaveAttribute(
      'href',
      '/products',
    );
    expect(apiService.post).toHaveBeenCalledWith(
      '/base-list/adopt',
      { supplier: 'SIGMA', marginPct: 40 },
      'fresh-token',
    );
    expect(onAdopted).toHaveBeenCalledTimes(1);
    expect(screen.getByText(/7 left out/)).toBeInTheDocument();
    expect(screen.getByText(/120 were not added/)).toBeInTheDocument();
  });

  it('blocks an out-of-range margin', async () => {
    renderChooser();
    await openForm();

    fireEvent.change(screen.getByLabelText('Target margin (%)'), { target: { value: '95' } });

    expect(screen.getByRole('alert')).toHaveTextContent('whole number from 0 to 90');
    expect(screen.getByRole('button', { name: 'Add base list products' })).toBeDisabled();
  });

  it('shows the server error and keeps the form when adopt fails', async () => {
    vi.mocked(apiService.post).mockRejectedValue(
      new Error('This store already uses a different base-list supplier'),
    );
    renderChooser();
    await openForm();

    fireEvent.click(screen.getByRole('button', { name: 'Add base list products' }));

    await screen.findByText('This store already uses a different base-list supplier');
    expect(screen.getByLabelText('Supplier')).toBeInTheDocument();
  });

  it('shows the over-plan state instead of the form', async () => {
    vi.mocked(apiService.get).mockResolvedValue({ ...status, overPlan: true, productCount: 620 });
    renderChooser();
    fireEvent.click(screen.getByRole('button', { name: 'Use the base list' }));

    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('over the 500'));
    expect(screen.queryByRole('button', { name: 'Add base list products' })).toBeNull();
  });

  it('stays on the choice when the status request fails', async () => {
    vi.mocked(apiService.get).mockRejectedValue(new Error('offline'));
    renderChooser();
    fireEvent.click(screen.getByRole('button', { name: 'Use the base list' }));

    await screen.findByText('offline');
    expect(screen.getByRole('button', { name: 'Use the base list' })).toBeEnabled();
  });
});

describe('estimateImport', () => {
  it('never goes below zero when the store is over its limit', () => {
    expect(estimateImport({ ...status, productCount: 900 }, 'API')).toBe(0);
  });
});
