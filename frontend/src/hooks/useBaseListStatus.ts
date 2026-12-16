import { useCallback, useEffect, useState } from 'react';
import type { BaseListStatus } from '@shared/base-list';
import { apiService } from '../lib/api.service';
import { useFreshApiToken } from './useFreshApiToken';

/**
 * The store's base-list status for the products page extras (top-up button, price
 * banner). A failed load leaves `status` null: the extras simply stay hidden.
 */
export function useBaseListStatus(token: string | null) {
  const getFreshApiToken = useFreshApiToken(token);
  const [status, setStatus] = useState<BaseListStatus | null>(null);
  const markOverPlan = useCallback(
    () => setStatus((prev) => (prev ? { ...prev, overPlan: true } : prev)),
    [],
  );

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
  }, [getFreshApiToken]);

  return { status, getFreshApiToken, markOverPlan };
}
