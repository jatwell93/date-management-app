import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { BaseListPriceSync } from '../BaseListPriceSync';
import { apiService } from '../../lib/api.service';

vi.mock('../../hooks/useFreshApiToken', () => {
  const getToken = vi.fn().mockResolvedValue('fresh-token');
  return { useFreshApiToken: () => getToken };
});

vi.mock('../../lib/api.service', () => ({
  apiService: { get: vi.fn(), post: vi.fn() },
}));

const status = {
  supplier: 'SIGMA',
  marginPct: 35,
  adoptedAt: null,
  tier: 'starter',
  tierLevel: 2,
  productCount: 10,
  skuLimit: 5000,
  overPlan: false,
  priceUpdatesAvailable: 3,
  availableBySupplier: { API: 1, SIGMA: 1, CH2: 1 },
};

const result = { marginPct: 35, updated: 2, skippedEdited: 1, retired: 1 };

const updateButton = () => screen.findByRole('button', { name: 'Update prices' });

describe('BaseListPriceSync', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(apiService.get).mockResolvedValue(status);
    vi.mocked(apiService.post).mockResolvedValue(result);
  });

  it('announces new prices, syncs with the recorded margin, then reports and reloads', async () => {
    const onSynced = vi.fn();
    render(<BaseListPriceSync token="t" onSynced={onSynced} />);

    expect(await screen.findByText(/New prices are available for 3 products/)).toBeInTheDocument();
    fireEvent.click(await updateButton());

    const summary = await screen.findByRole('status');
    expect(summary).toHaveTextContent('Updated 2 products.');
    expect(summary).toHaveTextContent('Left 1 product you edited unchanged.');
    expect(summary).toHaveTextContent('1 product no longer on the base list left alone.');
    expect(apiService.post).toHaveBeenCalledWith('/base-list/sync', {}, 'fresh-token');
    expect(onSynced).toHaveBeenCalledTimes(1);
  });

  it('sends a new margin when one is entered', async () => {
    render(<BaseListPriceSync token="t" />);

    fireEvent.change(await screen.findByLabelText('New margin % (optional)'), {
      target: { value: '30' },
    });
    fireEvent.click(await updateButton());

    await waitFor(() =>
      expect(apiService.post).toHaveBeenCalledWith(
        '/base-list/sync',
        { marginPct: 30 },
        'fresh-token',
      ),
    );
  });

  it('rejects an invalid margin without calling the server', async () => {
    render(<BaseListPriceSync token="t" />);

    fireEvent.change(await screen.findByLabelText('New margin % (optional)'), {
      target: { value: '95' },
    });
    fireEvent.click(await updateButton());

    expect(await screen.findByRole('alert')).toHaveTextContent('from 0 to 90');
    expect(apiService.post).not.toHaveBeenCalled();
  });

  it('shows the server error and keeps the banner when the sync fails', async () => {
    vi.mocked(apiService.post).mockRejectedValue(new Error('Your store holds more products'));
    render(<BaseListPriceSync token="t" />);

    fireEvent.click(await updateButton());

    expect(await screen.findByRole('alert')).toHaveTextContent('more products');
    expect(await updateButton()).toBeInTheDocument();
  });

  it('disables the button and explains when the store is over plan', async () => {
    vi.mocked(apiService.get).mockResolvedValue({ ...status, overPlan: true });
    render(<BaseListPriceSync token="t" />);

    expect(await updateButton()).toBeDisabled();
    expect(screen.getByRole('alert')).toHaveTextContent('more products than your plan allows');
  });

  it('renders nothing when no prices changed', async () => {
    vi.mocked(apiService.get).mockResolvedValue({ ...status, priceUpdatesAvailable: 0 });
    const { container } = render(<BaseListPriceSync token="t" />);

    await waitFor(() => expect(apiService.get).toHaveBeenCalled());
    expect(container).toBeEmptyDOMElement();
  });

  it('renders nothing when the status cannot be loaded', async () => {
    vi.mocked(apiService.get).mockRejectedValue(new Error('boom'));
    const { container } = render(<BaseListPriceSync token="t" />);

    await waitFor(() => expect(apiService.get).toHaveBeenCalled());
    expect(container).toBeEmptyDOMElement();
  });
});
