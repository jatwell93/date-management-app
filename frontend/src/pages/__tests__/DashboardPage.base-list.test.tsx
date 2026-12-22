import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { DashboardPage } from '../DashboardPage';
import { apiService } from '../../lib/api.service';

vi.mock('../../hooks/useFreshApiToken', () => {
  const getToken = vi.fn().mockResolvedValue('fresh-token');
  return { useFreshApiToken: () => getToken };
});

vi.mock('../../lib/api.service', () => ({
  apiService: { get: vi.fn(), post: vi.fn() },
}));

const dashboard = (totalProducts: number) => ({
  stats: { totalProducts, totalInventoryItems: 0, expiringItems: 0, expiredActionItems: 0 },
});

const renderDashboard = (role: string, totalProducts: number) => {
  vi.mocked(apiService.get).mockResolvedValue(dashboard(totalProducts));
  render(
    <MemoryRouter>
      <DashboardPage token="t" role={role} />
    </MemoryRouter>,
  );
  return screen.findByRole('heading', { name: 'Dashboard' });
};

describe('DashboardPage base-list chooser', () => {
  beforeEach(() => vi.clearAllMocks());

  it('shows the chooser to an admin with no products', async () => {
    await renderDashboard('admin', 0);

    expect(await screen.findByRole('button', { name: 'Use the base list' })).toBeInTheDocument();
  });

  it('hides it once the store has products', async () => {
    await renderDashboard('admin', 3);

    expect(screen.queryByRole('button', { name: 'Use the base list' })).toBeNull();
  });

  it('hides it from a non-admin even with no products', async () => {
    await renderDashboard('team_member', 0);
    await waitFor(() => expect(apiService.get).toHaveBeenCalled());

    expect(screen.queryByRole('button', { name: 'Use the base list' })).toBeNull();
  });
});
