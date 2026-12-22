import React, { useCallback, useState } from 'react';
import {
  MAX_BASE_LIST_MARGIN_PCT,
  type BaseListStatus,
  type SyncBaseListResult,
} from '@shared/base-list';
import { Button } from './ui/button';
import { apiService } from '../lib/api.service';
import { OVER_PLAN_MESSAGE, useBaseListStatus } from '../hooks/useBaseListStatus';
import type { useFreshApiToken } from '../hooks/useFreshApiToken';

interface BaseListPriceSyncProps {
  token: string | null;
  /** Called after a sync succeeds, so the page can reload its list. */
  onSynced?: () => void;
}

function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? '' : 's'}`;
}

function resultMessage(result: SyncBaseListResult): string {
  const parts = [`Updated ${plural(result.updated, 'product')}.`];
  if (result.skippedEdited > 0) {
    parts.push(`Left ${plural(result.skippedEdited, 'product')} you edited unchanged.`);
  }
  if (result.retired > 0) {
    parts.push(`${plural(result.retired, 'product')} no longer on the base list left alone.`);
  }
  return parts.join(' ');
}

/** The margin field's text as a whole percent, null when blank, NaN when invalid. */
function parseMarginText(text: string): number | null {
  const trimmed = text.trim();
  if (trimmed === '') return null;
  if (!/^\d{1,2}$/.test(trimmed)) return Number.NaN;
  const value = Number(trimmed);
  return value <= MAX_BASE_LIST_MARGIN_PCT ? value : Number.NaN;
}

function useSync(getFreshApiToken: ReturnType<typeof useFreshApiToken>, onSynced?: () => void) {
  const [margin, setMargin] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<SyncBaseListResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  const sync = useCallback(async () => {
    const marginPct = parseMarginText(margin);
    if (Number.isNaN(marginPct)) {
      setError('Enter a margin from 0 to 90, or leave it blank to keep the current one.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const authToken = await getFreshApiToken('base-list-sync');
      const body = marginPct === null ? {} : { marginPct };
      setResult(await apiService.post<SyncBaseListResult>('/base-list/sync', body, authToken));
      onSynced?.();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not update the prices.');
    } finally {
      setBusy(false);
    }
  }, [getFreshApiToken, margin, onSynced]);

  return { margin, setMargin, busy, result, error, sync };
}

function SyncControls({
  margin,
  onMarginChange,
  disabled,
  onSync,
}: {
  margin: string;
  onMarginChange: (value: string) => void;
  disabled: boolean;
  onSync: () => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <label htmlFor="sync-margin" className="text-sm font-medium">
        New margin % (optional)
      </label>
      <input
        id="sync-margin"
        value={margin}
        inputMode="numeric"
        onChange={(event) => onMarginChange(event.target.value)}
        className="min-h-11 w-20 rounded-md border bg-background px-2 text-sm"
      />
      <Button disabled={disabled} onClick={onSync}>
        Update prices
      </Button>
    </div>
  );
}

/**
 * "New prices available": shown when the owner's refreshed list has newer retail
 * prices than the store last imported. Syncing changes only products the store has
 * not edited, and reports what it did.
 */
export function BaseListPriceSync({ token, onSynced }: BaseListPriceSyncProps) {
  const { status, getFreshApiToken, refresh } = useBaseListStatus(token);
  const handleSynced = useCallback(() => {
    refresh();
    onSynced?.();
  }, [refresh, onSynced]);
  const sync = useSync(getFreshApiToken, handleSynced);

  if (sync.result) {
    return (
      <section aria-label="Base list price update" className="border-b pb-4">
        <p role="status">{resultMessage(sync.result)}</p>
      </section>
    );
  }
  if (!status || status.priceUpdatesAvailable === 0) return null;
  return <PriceSyncBanner status={status} sync={sync} />;
}

function Alert({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <p role="alert" className="text-sm text-semantic-critical">
      {message}
    </p>
  );
}

function PriceSyncBanner({
  status,
  sync,
}: {
  status: BaseListStatus;
  sync: ReturnType<typeof useSync>;
}) {
  return (
    <section aria-label="Base list price update" className="space-y-2 border-b pb-4">
      <p className="text-sm">
        New prices are available for {plural(status.priceUpdatesAvailable, 'product')}. Updating
        changes only products whose price you have not edited, and re-estimates their cost.
      </p>
      <SyncControls
        margin={sync.margin}
        onMarginChange={sync.setMargin}
        disabled={sync.busy || status.overPlan}
        onSync={() => void sync.sync()}
      />
      <Alert message={status.overPlan ? OVER_PLAN_MESSAGE : null} />
      <Alert message={sync.error} />
    </section>
  );
}

export default BaseListPriceSync;
