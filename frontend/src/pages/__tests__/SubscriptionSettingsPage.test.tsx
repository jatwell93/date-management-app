import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { SubscriptionSettingsPage } from '../SubscriptionSettingsPage';

vi.mock('../../hooks/useFreshApiToken', () => ({
  useFreshApiToken: (() => {
    const callbacks = new Map<string, jest.Mock>();
    return (token: string | null) => {
      const key = token ?? '__missing__';
      if (!callbacks.has(key)) {
        callbacks.set(key, vi.fn().mockResolvedValue(token || undefined));
      }
      return callbacks.get(key);
    };
  })(),
}));

vi.mock('@sentry/react', () => ({
  captureException: vi.fn(),
}));

vi.mock('../../components/SubscriptionDashboard', () => ({
  SubscriptionDashboard: () => <div>Subscription dashboard</div>,
}));

vi.mock('../../components/UpgradeModal', () => ({
  UpgradeModal: ({
    onSelectPlan,
    currentTier,
  }: {
    onSelectPlan: (tier: string, cycle: string) => void;
    currentTier: string;
  }) => (
    <div>
      <output data-testid="current-tier">{currentTier}</output>
      <button type="button" onClick={() => onSelectPlan('starter', 'annual')}>
        Select Starter Annual
      </button>
      <button type="button" onClick={() => onSelectPlan('professional', 'monthly')}>
        Select Professional Monthly
      </button>
      <button type="button" onClick={() => onSelectPlan('enterprise', 'monthly')}>
        Contact Enterprise Sales
      </button>
    </div>
  ),
}));

vi.mock('../../components/ManageSubscriptionButton', () => ({
  ManageSubscriptionButton: () => <button type="button">Manage Billing</button>,
}));

vi.mock('../../components/UsageWarning', () => ({
  UsageWarning: () => <div>Usage warning</div>,
}));

global.fetch = vi.fn();

describe('SubscriptionSettingsPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(window, 'alert').mockImplementation(() => undefined);
    process.env.REACT_APP_STRIPE_PRICE_STARTER_MONTHLY = 'price_starter_monthly';
    process.env.REACT_APP_STRIPE_PRICE_STARTER_ANNUAL = 'price_starter_annual';
    process.env.REACT_APP_STRIPE_PRICE_PROFESSIONAL_MONTHLY = 'price_professional_monthly';
    process.env.REACT_APP_STRIPE_PRICE_PROFESSIONAL_ANNUAL = 'price_professional_annual';
  });

  it('shows a recoverable error when billing settings fail to load', async () => {
    (global.fetch as jest.Mock).mockResolvedValue({
      ok: false,
      json: async () => ({ error: 'Subscription unavailable' }),
    });

    render(<SubscriptionSettingsPage token="test-token" />);

    await waitFor(() => {
      expect(screen.getByText(/Unable to load billing settings/i)).toBeInTheDocument();
    });

    expect(screen.getByText(/Your subscription details could not be loaded/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Retry billing data/i })).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent(/Unable to load billing settings/i);
    expect(
      screen.getByRole('heading', { level: 2, name: /Unable to load billing settings/i }),
    ).toBeInTheDocument();
  });

  it('retries loading billing settings when the retry action is clicked', async () => {
    (global.fetch as jest.Mock)
      .mockResolvedValueOnce({
        ok: false,
        json: async () => ({ error: 'Subscription unavailable' }),
      })
      .mockResolvedValueOnce({
        ok: false,
        json: async () => ({ error: 'Usage unavailable' }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          tierLevel: 'starter',
          status: 'active',
          billingCycle: 'monthly',
        }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          skus: { current: 10, limit: 500 },
          users: { current: 1, limit: 1 },
          storage: { current: 0, limit: 1073741824 },
        }),
      });

    render(<SubscriptionSettingsPage token="test-token" />);

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Retry billing data/i })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /Retry billing data/i }));

    await waitFor(() => {
      expect(screen.queryByText(/Unable to load billing settings/i)).not.toBeInTheDocument();
    });
  });

  it('starts Checkout with the Starter annual launch price', async () => {
    (global.fetch as jest.Mock)
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ tierLevel: 'free', status: 'active' }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          skus: { current: 0, limit: 500 },
          users: { current: 1, limit: 1 },
          storage: { current: 0, limit: 1073741824 },
        }),
      })
      .mockResolvedValueOnce({ ok: false, json: async () => ({ error: 'stop after request' }) });

    render(<SubscriptionSettingsPage token="test-token" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Select Starter Annual' }));

    await waitFor(() => {
      expect(global.fetch).toHaveBeenCalledWith(
        expect.stringContaining('/subscription/create-checkout-session'),
        expect.objectContaining({ body: expect.stringContaining('price_starter_annual') }),
      );
    });
  });

  it('hides Manage Billing and shows a subscribe CTA for a free plan', async () => {
    (global.fetch as jest.Mock)
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ tierLevel: 'free', status: 'active' }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          skus: { current: 0, limit: 500 },
          users: { current: 1, limit: 1 },
          storage: { current: 0, limit: 1073741824 },
        }),
      });

    render(<SubscriptionSettingsPage token="test-token" />);

    expect(await screen.findByRole('button', { name: /View plans/i })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Manage Billing/i })).not.toBeInTheDocument();
    // 44px touch target for handheld scanners.
    expect(screen.getByRole('button', { name: /View plans/i })).toHaveClass('min-h-11');
  });

  it('renders a labelled section without a second container gutter inside the shell main', async () => {
    (global.fetch as jest.Mock).mockResolvedValue({ ok: false, json: async () => ({}) });

    render(<SubscriptionSettingsPage token="test-token" />);

    const region = screen.getByRole('region', { name: 'Subscription & Billing' });
    expect(region.tagName).toBe('SECTION');
    expect(region).not.toHaveClass('container', 'px-4', 'py-8');
    expect(screen.queryByRole('main')).not.toBeInTheDocument();
    await screen.findByText(/Unable to load billing settings/i);
  });

  it('shows Manage Billing for an active paid plan', async () => {
    (global.fetch as jest.Mock)
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ tierLevel: 'starter', status: 'active' }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          skus: { current: 0, limit: 5000 },
          users: { current: 1, limit: 3 },
          storage: { current: 0, limit: 10737418240 },
        }),
      });

    render(<SubscriptionSettingsPage token="test-token" />);

    expect(await screen.findByRole('button', { name: /Manage Billing/i })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /View plans/i })).not.toBeInTheDocument();
  });

  it('shows Manage Billing for a canceled paid plan that still has a Stripe customer', async () => {
    (global.fetch as jest.Mock)
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ tierLevel: 'starter', status: 'canceled' }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          skus: { current: 0, limit: 5000 },
          users: { current: 1, limit: 3 },
          storage: { current: 0, limit: 10737418240 },
        }),
      });

    render(<SubscriptionSettingsPage token="test-token" />);

    expect(await screen.findByRole('button', { name: /Manage Billing/i })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /View plans/i })).not.toBeInTheDocument();
  });

  it.each([
    ['trialing', 'free'],
    ['canceled', 'free'],
    ['active', 'professional'],
  ])('offers plans to a %s professional account as %s', async (status, expected) => {
    (global.fetch as jest.Mock)
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ tierLevel: 'professional', status }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          skus: { current: 0, limit: 50000 },
          users: { current: 1, limit: 10 },
          storage: { current: 0, limit: 107374182400 },
        }),
      });

    render(<SubscriptionSettingsPage token="test-token" />);

    // 'free' is also the pre-load value, so wait for the fetched data first.
    await screen.findAllByText('Usage warning');
    await waitFor(() => expect(screen.getByTestId('current-tier')).toHaveTextContent(expected));
  });

  const usageResponse = {
    ok: true,
    json: async () => ({
      skus: { current: 0, limit: 5000 },
      users: { current: 1, limit: 3 },
      storage: { current: 0, limit: 10737418240 },
    }),
  };

  it.each(['active', 'past_due'])(
    'sends Change Plan to the billing portal for a %s subscriber',
    async (status) => {
      (global.fetch as jest.Mock)
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({ tierLevel: 'starter', status }),
        })
        .mockResolvedValueOnce(usageResponse)
        .mockResolvedValueOnce({ ok: false, json: async () => ({}) });

      render(<SubscriptionSettingsPage token="test-token" />);
      fireEvent.click(await screen.findByRole('button', { name: 'Change Plan' }));

      expect(await screen.findByText(/Unable to open the billing portal/)).toBeInTheDocument();
      expect(global.fetch).toHaveBeenLastCalledWith(
        expect.stringContaining('/subscription/create-portal-session'),
        expect.anything(),
      );
    },
  );

  it('falls back to the billing portal when checkout answers 409', async () => {
    (global.fetch as jest.Mock)
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ tierLevel: 'free', status: 'active' }),
      })
      .mockResolvedValueOnce(usageResponse)
      .mockResolvedValueOnce({ ok: false, status: 409, json: async () => ({}) })
      .mockResolvedValueOnce({ ok: false, json: async () => ({}) });

    render(<SubscriptionSettingsPage token="test-token" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Select Starter Annual' }));

    await waitFor(() => expect(global.fetch).toHaveBeenCalledTimes(4));
    expect(global.fetch).toHaveBeenLastCalledWith(
      expect.stringContaining('/subscription/create-portal-session'),
      expect.anything(),
    );
  });

  it('does not start Checkout for Enterprise contact sales', async () => {
    (global.fetch as jest.Mock)
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ tierLevel: 'free', status: 'active' }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          skus: { current: 0, limit: 500 },
          users: { current: 1, limit: 1 },
          storage: { current: 0, limit: 1073741824 },
        }),
      });

    render(<SubscriptionSettingsPage token="test-token" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Contact Enterprise Sales' }));

    expect(
      await screen.findByText(
        'Enterprise plans are configured by contract. Please contact support.',
      ),
    ).toBeInTheDocument();
    expect(global.fetch).toHaveBeenCalledTimes(2);
  });
});
