import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { BrowserRouter } from 'react-router-dom';

import { TrialBanner } from '../TrialBanner';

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

const trialStatus = {
  isInTrial: true,
  isTrialExpired: false,
  subscription: {
    status: 'TRIALING',
    tierLevel: 'professional',
    trialEndDate: '2026-06-01',
    trialStartedAt: '2026-05-18',
    trialConvertedAt: null,
    daysRemaining: 14,
    billingCycle: null,
  },
  tierLimits: {
    maxUsers: 1,
    maxProducts: 500,
    maxStoreAreas: 3,
    features: [],
  },
};

describe('TrialBanner', () => {
  beforeEach(() => {
    vi.spyOn(global, 'fetch').mockResolvedValue({
      ok: true,
      json: async () => trialStatus,
    } as Response);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  const paid = (subscription: object) => ({
    isInTrial: false,
    isTrialExpired: false,
    subscription: { ...trialStatus.subscription, daysRemaining: null, ...subscription },
    tierLimits: trialStatus.tierLimits,
  });

  const renderWith = (body: object) => {
    vi.mocked(global.fetch).mockResolvedValue({ ok: true, json: async () => body } as Response);
    render(
      <BrowserRouter>
        <TrialBanner token="test-token" />
      </BrowserRouter>,
    );
  };

  it('shows Free, not an active plan, after an immediate cancellation', async () => {
    renderWith(paid({ status: 'CANCELED', tierLevel: 'starter', effectiveTierLevel: 'free' }));

    expect(await screen.findByText("You're on the Free plan")).toBeInTheDocument();
    expect(screen.queryByText(/active subscription/i)).not.toBeInTheDocument();
  });

  it('keeps the paid plan while a cancellation waits for the period end', async () => {
    renderWith(paid({ status: 'CANCELED', tierLevel: 'starter', effectiveTierLevel: 'starter' }));

    expect(await screen.findByText(/active subscription: Starter/i)).toHaveTextContent(
      'A$39/month',
    );
  });

  it('prices the plan by its own tier and billing cycle', async () => {
    renderWith(
      paid({
        status: 'ACTIVE',
        tierLevel: 'professional',
        effectiveTierLevel: 'professional',
        billingCycle: 'annual',
      }),
    );

    expect(await screen.findByText(/active subscription: Professional/i)).toHaveTextContent(
      'A$82.50/month',
    );
  });

  it('still renders for a tier name it does not know, without a price', async () => {
    renderWith(paid({ status: 'ACTIVE', tierLevel: 'legacy', effectiveTierLevel: 'legacy' }));

    const banner = await screen.findByText(/active subscription: legacy/i);
    expect(banner).not.toHaveTextContent('A$');
  });

  it('lets users dismiss the trial CTA for the current page session', async () => {
    render(
      <BrowserRouter>
        <TrialBanner token="test-token" />
      </BrowserRouter>,
    );

    expect(await screen.findByText(/14 days left/i)).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: /dismiss trial message/i }));

    await waitFor(() => {
      expect(screen.queryByText(/14 days left/i)).not.toBeInTheDocument();
    });
  });
});
