import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { BaseListTopUp } from '../BaseListTopUp';
import { apiService } from '../../lib/api.service';

vi.mock('../../hooks/useFreshApiToken', () => {
  const getToken = vi.fn().mockResolvedValue('fresh-token');
  return { useFreshApiToken: () => getToken };
});

vi.mock('../../lib/api.service', () => ({
  apiService: { get: vi.fn(), post: vi.fn() },
}));

const status = {
  supplier: 'CH2',
  marginPct: 40,
  adoptedAt: null,
  tier: 'starter',
  tierLevel: 2,
  productCount: 10,
  skuLimit: 5000,
  overPlan: false,
  availableBySupplier: { API: 1, SIGMA: 1, CH2: 1 },
};

const result = {
  supplier: 'CH2',
  marginPct: 40,
  imported: 12,
  skippedNoSupplierSku: 0,
  skippedLimit: 0,
  limitReached: false,
};

const button = () => screen.findByRole('button', { name: 'Add more from the base list' });

describe('BaseListTopUp', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(apiService.get).mockResolvedValue(status);
    vi.mocked(apiService.post).mockResolvedValue(result);
  });

  it('tops up with an empty body when a supplier is already recorded, then reports and reloads', async () => {
    const onToppedUp = vi.fn();
    render(<BaseListTopUp token="t" onToppedUp={onToppedUp} />);

    fireEvent.click(await button());

    expect(await screen.findByRole('status')).toHaveTextContent('Added 12 products');
    expect(apiService.post).toHaveBeenCalledWith('/base-list/top-up', {}, 'fresh-token');
    expect(screen.queryByLabelText('Supplier')).not.toBeInTheDocument();
    expect(onToppedUp).toHaveBeenCalledTimes(1);
  });

  it('asks for a supplier when none is recorded and sends it', async () => {
    vi.mocked(apiService.get).mockResolvedValue({ ...status, supplier: null, marginPct: null });
    render(<BaseListTopUp token="t" />);

    fireEvent.change(await screen.findByLabelText('Supplier'), { target: { value: 'API' } });
    fireEvent.click(await button());

    await waitFor(() =>
      expect(apiService.post).toHaveBeenCalledWith(
        '/base-list/top-up',
        { supplier: 'API' },
        'fresh-token',
      ),
    );
  });

  it('disables the button and explains when the store is over plan', async () => {
    vi.mocked(apiService.get).mockResolvedValue({ ...status, overPlan: true });
    render(<BaseListTopUp token="t" />);

    expect(await button()).toBeDisabled();
    expect(screen.getByRole('alert')).toHaveTextContent('more products than your plan allows');
  });

  it('shows the server error when the top-up fails', async () => {
    vi.mocked(apiService.post).mockRejectedValue(new Error('This store already uses SIGMA'));
    render(<BaseListTopUp token="t" />);

    fireEvent.click(await button());

    expect(await screen.findByRole('alert')).toHaveTextContent('already uses SIGMA');
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it.each([
    [{}, 'All base list items for your plan are already in your products.'],
    [{ skippedNoSupplierSku: 3 }, 'All base list items for your plan with a CH2 code are already'],
    [{ skippedLimit: 5, limitReached: true }, "No products were added. Your plan's product limit"],
  ])('explains why nothing was added (%o)', async (outcome, message) => {
    vi.mocked(apiService.post).mockResolvedValue({ ...result, imported: 0, ...outcome });
    render(<BaseListTopUp token="t" />);

    fireEvent.click(await button());

    expect(await screen.findByRole('status')).toHaveTextContent(message);
    expect(screen.getByRole('status')).not.toHaveTextContent('Added 0');
  });

  it('renders nothing when the status cannot be loaded', async () => {
    vi.mocked(apiService.get).mockRejectedValue(new Error('boom'));
    const { container } = render(<BaseListTopUp token="t" />);

    await waitFor(() => expect(apiService.get).toHaveBeenCalled());
    expect(container).toBeEmptyDOMElement();
  });
});
