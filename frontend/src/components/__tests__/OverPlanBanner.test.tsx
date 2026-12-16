import { render, screen, waitFor } from '@testing-library/react';
import { OverPlanBanner } from '../OverPlanBanner';
import { apiService } from '../../lib/api.service';

vi.mock('../../hooks/useFreshApiToken', () => {
  const getToken = vi.fn().mockResolvedValue('fresh-token');
  return { useFreshApiToken: () => getToken };
});

vi.mock('../../lib/api.service', () => ({
  apiService: { get: vi.fn() },
}));

const status = {
  supplier: 'SIGMA',
  marginPct: 35,
  adoptedAt: null,
  tier: 'free',
  tierLevel: 1,
  productCount: 620,
  skuLimit: 500,
  overPlan: true,
  priceUpdatesAvailable: 0,
  availableBySupplier: { API: 1, SIGMA: 1, CH2: 1 },
};

describe('OverPlanBanner', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('explains the freeze and the options when the store is over plan', async () => {
    vi.mocked(apiService.get).mockResolvedValue(status);
    render(<OverPlanBanner token="t" />);

    const banner = await screen.findByRole('alert');
    expect(banner).toHaveTextContent('620 products, over the 500 product limit');
    expect(banner).toHaveTextContent('frozen');
    expect(banner).toHaveTextContent('existing expiries are still listed');
    expect(banner).toHaveTextContent('Upgrade your plan');
  });

  it('refetches and hides when the page reloads after the store leaves over plan', async () => {
    vi.mocked(apiService.get).mockResolvedValueOnce(status);
    const { rerender } = render(<OverPlanBanner token="t" refreshKey={0} />);
    await screen.findByRole('alert');

    vi.mocked(apiService.get).mockResolvedValueOnce({ ...status, overPlan: false });
    rerender(<OverPlanBanner token="t" refreshKey={1} />);

    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument());
    expect(apiService.get).toHaveBeenCalledTimes(2);
  });

  it('renders nothing when the store is within its plan', async () => {
    vi.mocked(apiService.get).mockResolvedValue({ ...status, overPlan: false });
    render(<OverPlanBanner token="t" />);

    await waitFor(() => expect(apiService.get).toHaveBeenCalled());
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});
