import React, { useCallback, useEffect, useState } from 'react';
import {
  BASE_LIST_SUPPLIERS,
  DEFAULT_BASE_LIST_SUPPLIER,
  type AdoptBaseListResult,
  type BaseListStatus,
  type BaseListSupplier,
} from '@shared/base-list';
import { Button } from './ui/button';
import { apiService } from '../lib/api.service';
import { useFreshApiToken } from '../hooks/useFreshApiToken';

interface BaseListTopUpProps {
  token: string | null;
  /** Called after a top-up succeeds, so the page can reload its list. */
  onToppedUp?: () => void;
}

const SUPPLIER_LABELS: Record<BaseListSupplier, string> = {
  API: 'API',
  SIGMA: 'Sigma',
  CH2: 'CH2',
};

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : 'Could not add the base list products.';
}

function resultMessage(result: AdoptBaseListResult): string {
  const added = `Added ${result.imported} products from the base list.`;
  return result.limitReached ? `${added} Your plan's product limit was reached.` : added;
}

function useBaseListStatus(token: string | null) {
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
        // The button is an extra: without a status the page simply omits it.
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [getFreshApiToken]);

  return { status, getFreshApiToken, markOverPlan };
}

function SupplierSelect({
  value,
  onChange,
}: {
  value: BaseListSupplier;
  onChange: (supplier: BaseListSupplier) => void;
}) {
  return (
    <>
      <label htmlFor="top-up-supplier" className="text-sm font-medium">
        Supplier
      </label>
      <select
        id="top-up-supplier"
        value={value}
        onChange={(event) => onChange(event.target.value as BaseListSupplier)}
        className="min-h-11 rounded-md border bg-background px-2 text-sm"
      >
        {BASE_LIST_SUPPLIERS.map((supplier) => (
          <option key={supplier} value={supplier}>
            {SUPPLIER_LABELS[supplier]}
          </option>
        ))}
      </select>
    </>
  );
}

const OVER_PLAN_MESSAGE =
  'Your store holds more products than your plan allows. Remove products or upgrade first.';

function TopUpFeedback({ error, message }: { error: string | null; message: string | null }) {
  return (
    <>
      {error ? (
        <p role="alert" className="text-sm text-semantic-critical">
          {error}
        </p>
      ) : null}
      {message ? <p role="status">{message}</p> : null}
    </>
  );
}

function TopUpControls({
  showSupplier,
  supplier,
  onSupplierChange,
  disabled,
  onTopUp,
}: {
  showSupplier: boolean;
  supplier: BaseListSupplier;
  onSupplierChange: (supplier: BaseListSupplier) => void;
  disabled: boolean;
  onTopUp: () => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      {showSupplier ? <SupplierSelect value={supplier} onChange={onSupplierChange} /> : null}
      <Button disabled={disabled} onClick={onTopUp}>
        Add more from the base list
      </Button>
    </div>
  );
}

function useTopUp(
  recordedSupplier: BaseListSupplier | null,
  getFreshApiToken: ReturnType<typeof useFreshApiToken>,
  markOverPlan: () => void,
  onToppedUp?: () => void,
) {
  const [supplier, setSupplier] = useState<BaseListSupplier>(DEFAULT_BASE_LIST_SUPPLIER);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const topUp = useCallback(async () => {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const authToken = await getFreshApiToken('base-list-top-up');
      const body = recordedSupplier ? {} : { supplier };
      const result = await apiService.post<AdoptBaseListResult>(
        '/base-list/top-up',
        body,
        authToken,
      );
      setMessage(resultMessage(result));
      if (result.limitReached) markOverPlan();
      onToppedUp?.();
    } catch (err: unknown) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }, [getFreshApiToken, markOverPlan, onToppedUp, recordedSupplier, supplier]);

  return { supplier, setSupplier, busy, message, error, topUp };
}

/**
 * "Add more from the base list": after an upgrade, or for a store that began with
 * its own list. A recorded supplier and margin are reused by the server; a store
 * with none picks a supplier here.
 */
export function BaseListTopUp({ token, onToppedUp }: BaseListTopUpProps) {
  const { status, getFreshApiToken, markOverPlan } = useBaseListStatus(token);
  const recordedSupplier = status?.supplier ?? null;
  const { supplier, setSupplier, busy, message, error, topUp } = useTopUp(
    recordedSupplier,
    getFreshApiToken,
    markOverPlan,
    onToppedUp,
  );

  if (status === null) return null;

  return (
    <section aria-label="Base list top-up" className="space-y-2 border-b pb-4">
      <p className="text-sm text-semantic-text-secondary">
        Upgraded your plan or started with your own list? Add the base list products your plan now
        allows. Products you already have are left unchanged.
      </p>
      <TopUpControls
        showSupplier={!recordedSupplier}
        supplier={supplier}
        onSupplierChange={setSupplier}
        disabled={busy || status.overPlan}
        onTopUp={() => void topUp()}
      />
      <TopUpFeedback error={status.overPlan ? OVER_PLAN_MESSAGE : error} message={message} />
    </section>
  );
}

export default BaseListTopUp;
