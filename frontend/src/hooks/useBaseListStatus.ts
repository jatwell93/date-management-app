import { useCallback, useEffect, useState } from 'react';
import type { BaseListStatus } from '@shared/base-list';
import { apiService } from '../lib/api.service';
import { useFreshApiToken } from './useFreshApiToken';

export const OVER_PLAN_MESSAGE =
  'Your store holds more products than your plan allows. Remove products on the Products page or upgrade first.';

/**
 * The store's base-list status for the products page extras (top-up button, price
 * banner). A failed load leaves `status` null: the extras simply stay hidden.
 */
export function useBaseListStatus(token: string | null, refreshKey = 0) {
  const getFreshApiToken = useFreshApiToken(token);
  const [status, setStatus] = useState<BaseListStatus | null>(null);
  const markOverPlan = useCallback(
    () => setStatus((prev) => (prev ? { ...prev, overPlan: true } : prev)),
    [],
  );

  const [reloads, setReloads] = useState(0);
  const refresh = useCallback(() => setReloads((count) => count + 1), []);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        const authToken = await getFreshApiToken('base-list-status');
        const loaded = await apiService.get<BaseListStatus>('/base-list/status', authToken);
        if (!cancelled) setStatus(loaded);
      } catch {
        // The extras are optional: without a status the page simply omits them.
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [getFreshApiToken, reloads, refreshKey]);

  return { status, getFreshApiToken, markOverPlan, refresh };
}
