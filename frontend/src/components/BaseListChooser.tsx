import React, { useCallback, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  BASE_LIST_SUPPLIERS,
  DEFAULT_BASE_LIST_MARGIN_PCT,
  MAX_BASE_LIST_MARGIN_PCT,
  MIN_BASE_LIST_MARGIN_PCT,
  type AdoptBaseListResult,
  type BaseListStatus,
  type BaseListSupplier,
} from '@shared/base-list';
import { Card, CardContent, CardHeader, CardTitle } from './ui/card';
import { Button, buttonVariants } from './ui/button';
import { apiService } from '../lib/api.service';
import { useFreshApiToken } from '../hooks/useFreshApiToken';

interface BaseListChooserProps {
  token: string | null;
  /** Called after a successful adopt so the page can reload its counts. */
  onAdopted?: () => void;
}

type Step = 'choice' | 'loading' | 'configure' | 'adopting' | 'done';

const SUPPLIER_LABELS: Record<BaseListSupplier, string> = {
  API: 'API',
  SIGMA: 'Sigma',
  CH2: 'CH2',
};

const countFormatter = new Intl.NumberFormat('en-AU');

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : 'Something went wrong. Please try again.';
}

function parseMargin(text: string): number | null {
  const trimmed = text.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const value = Number(trimmed);
  const inRange = value >= MIN_BASE_LIST_MARGIN_PCT && value <= MAX_BASE_LIST_MARGIN_PCT;
  return inRange ? value : null;
}

/** How many products an adopt with this supplier would add, at most. */
export function estimateImport(status: BaseListStatus, supplier: BaseListSupplier): number {
  const room = Math.max(status.skuLimit - status.productCount, 0);
  return Math.min(status.availableBySupplier[supplier] ?? 0, room);
}

function ImportSummary({
  status,
  supplier,
}: {
  status: BaseListStatus;
  supplier: BaseListSupplier;
}) {
  const available = status.availableBySupplier[supplier] ?? 0;
  const willImport = estimateImport(status, supplier);
  return (
    <p data-testid="base-list-summary" className="text-sm text-semantic-text-secondary">
      About {countFormatter.format(willImport)} products will be added from{' '}
      {SUPPLIER_LABELS[supplier]}
      {available > willImport
        ? ` (${countFormatter.format(available - willImport)} more are over your plan limit)`
        : ''}
      . Products with no {SUPPLIER_LABELS[supplier]} code are left out.
    </p>
  );
}

interface ConfigureFormProps {
  status: BaseListStatus;
  busy: boolean;
  error: string | null;
  onSubmit: (supplier: BaseListSupplier, marginPct: number) => void;
}

function ConfigureForm({ status, busy, error, onSubmit }: ConfigureFormProps) {
  const [supplier, setSupplier] = useState<BaseListSupplier>(status.supplier ?? 'API');
  const [marginText, setMarginText] = useState(
    String(status.marginPct ?? DEFAULT_BASE_LIST_MARGIN_PCT),
  );
  const margin = parseMargin(marginText);
  const supplierLocked = status.supplier !== null;

  return (
    <form
      className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (margin !== null) onSubmit(supplier, margin);
      }}
    >
      <div className="space-y-1">
        <label htmlFor="base-list-supplier" className="text-sm font-medium">
          Supplier
        </label>
        <select
          id="base-list-supplier"
          value={supplier}
          disabled={supplierLocked}
          onChange={(event) => setSupplier(event.target.value as BaseListSupplier)}
          className="block min-h-11 w-full rounded-md border bg-background px-3 text-sm"
        >
          {BASE_LIST_SUPPLIERS.map((code) => (
            <option key={code} value={code}>
              {SUPPLIER_LABELS[code]}
            </option>
          ))}
        </select>
      </div>

      <div className="space-y-1">
        <label htmlFor="base-list-margin" className="text-sm font-medium">
          Target margin (%)
        </label>
        <input
          id="base-list-margin"
          type="number"
          inputMode="numeric"
          min={MIN_BASE_LIST_MARGIN_PCT}
          max={MAX_BASE_LIST_MARGIN_PCT}
          step={1}
          value={marginText}
          onChange={(event) => setMarginText(event.target.value)}
          aria-invalid={margin === null}
          className="block min-h-11 w-full rounded-md border bg-background px-3 text-sm"
        />
        <p className="text-sm text-semantic-text-tertiary">
          Costs are estimates worked out from the recommended retail price at this margin. You can
          edit any cost afterwards.
        </p>
        {margin === null ? (
          <p role="alert" className="text-sm text-semantic-critical">
            Enter a whole number from {MIN_BASE_LIST_MARGIN_PCT} to {MAX_BASE_LIST_MARGIN_PCT}.
          </p>
        ) : null}
      </div>

      <ImportSummary status={status} supplier={supplier} />

      {error ? (
        <p role="alert" className="text-sm text-semantic-critical">
          {error}
        </p>
      ) : null}

      <Button type="submit" disabled={busy || margin === null}>
        {busy ? 'Adding products…' : 'Add base list products'}
      </Button>
    </form>
  );
}

function OverPlanNotice({ status }: { status: BaseListStatus }) {
  return (
    <p role="alert" className="text-sm text-semantic-critical">
      Your store holds {countFormatter.format(status.productCount)} products, which is over the{' '}
      {countFormatter.format(status.skuLimit)} product limit of your plan. Upgrade your plan or
      remove products before adding the base list.
    </p>
  );
}

function AdoptedNotice({ result }: { result: AdoptBaseListResult }) {
  return (
    <div role="status" className="space-y-1 text-sm">
      <p className="font-medium">
        Added {countFormatter.format(result.imported)} products from{' '}
        {SUPPLIER_LABELS[result.supplier]}.
      </p>
      {result.skippedNoSupplierSku > 0 ? (
        <p className="text-semantic-text-secondary">
          {countFormatter.format(result.skippedNoSupplierSku)} left out for lack of a supplier code.
        </p>
      ) : null}
      {result.limitReached ? (
        <p className="text-semantic-text-secondary">
          Your plan limit was reached, so {countFormatter.format(result.skippedLimit)} were not
          added.
        </p>
      ) : null}
      <Link to="/products" className={buttonVariants({ variant: 'outline' })}>
        View products
      </Link>
    </div>
  );
}

function ChoiceStep({
  loading,
  error,
  onChoose,
}: {
  loading: boolean;
  error: string | null;
  onChoose: () => void;
}) {
  return (
    <>
      <p className="text-sm text-semantic-text-secondary">
        Your store has no products yet. Start from our base list of common pharmacy products, or
        upload your own catalogue.
      </p>
      {error ? (
        <p role="alert" className="text-sm text-semantic-critical">
          {error}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button onClick={onChoose} disabled={loading}>
          Use the base list
        </Button>
        <Link to="/csv-upload" className={buttonVariants({ variant: 'outline' })}>
          Upload my own
        </Link>
      </div>
    </>
  );
}

function ConfigureStep(props: ConfigureFormProps) {
  if (props.status.overPlan) return <OverPlanNotice status={props.status} />;
  return <ConfigureForm {...props} />;
}

function useBaseListChooser({ token, onAdopted }: BaseListChooserProps) {
  const getFreshApiToken = useFreshApiToken(token);
  const [step, setStep] = useState<Step>('choice');
  const [status, setStatus] = useState<BaseListStatus | null>(null);
  const [result, setResult] = useState<AdoptBaseListResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  const chooseBaseList = useCallback(async () => {
    setError(null);
    setStep('loading');
    try {
      const authToken = await getFreshApiToken('base-list-status');
      setStatus(await apiService.get<BaseListStatus>('/base-list/status', authToken));
      setStep('configure');
    } catch (err: unknown) {
      setError(errorMessage(err));
      setStep('choice');
    }
  }, [getFreshApiToken]);

  const adopt = useCallback(
    async (supplier: BaseListSupplier, marginPct: number) => {
      setError(null);
      setStep('adopting');
      try {
        const authToken = await getFreshApiToken('base-list-adopt');
        const body = { supplier, marginPct };
        setResult(await apiService.post<AdoptBaseListResult>('/base-list/adopt', body, authToken));
        setStep('done');
        onAdopted?.();
      } catch (err: unknown) {
        setError(errorMessage(err));
        setStep('configure');
      }
    },
    [getFreshApiToken, onAdopted],
  );

  return { step, status, result, error, chooseBaseList, adopt };
}

export function BaseListChooser(props: BaseListChooserProps) {
  const { step, status, result, error, chooseBaseList, adopt } = useBaseListChooser(props);
  const choosing = step === 'choice' || step === 'loading';
  const configuring = step === 'configure' || step === 'adopting';

  return (
    <Card role="region" aria-labelledby="base-list-chooser-heading" className="gap-4 py-4 sm:py-6">
      <CardHeader className="px-4 sm:px-6">
        <CardTitle>
          <h2 id="base-list-chooser-heading">Set up your products</h2>
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4 px-4 sm:px-6">
        {result && step === 'done' ? <AdoptedNotice result={result} /> : null}
        {choosing ? (
          <ChoiceStep loading={step === 'loading'} error={error} onChoose={chooseBaseList} />
        ) : null}
        {configuring && status ? (
          <ConfigureStep
            status={status}
            busy={step === 'adopting'}
            error={error}
            onSubmit={adopt}
          />
        ) : null}
      </CardContent>
    </Card>
  );
}
