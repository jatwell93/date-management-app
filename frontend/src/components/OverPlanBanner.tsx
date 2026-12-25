import React from 'react';
import { useBaseListStatus } from '../hooks/useBaseListStatus';

const countFormatter = new Intl.NumberFormat('en-AU');

/**
 * Shown when the store holds more products than its plan allows. Some products
 * are then frozen: they no longer appear in search or scanning, though their
 * existing expiries stay visible. Nothing is deleted.
 */
export function OverPlanBanner({
  token,
  refreshKey,
}: {
  token: string | null;
  /** Changes when the page reloads (e.g. after a top-up), so the status is refetched. */
  refreshKey?: number;
}) {
  const { status } = useBaseListStatus(token, refreshKey);
  if (!status?.overPlan) return null;
  return (
    <section
      aria-label="Over plan"
      role="alert"
      className="space-y-1 border-b pb-4 text-sm text-semantic-critical"
    >
      <p className="font-medium">
        Your store holds {countFormatter.format(status.productCount)} products, over the{' '}
        {countFormatter.format(status.skuLimit)} product limit of your plan.
      </p>
      <p>
        The extra base list products are frozen: you can no longer find or scan them when adding an
        expiry, but their existing expiries are still listed and nothing has been deleted. Upgrade
        your plan to unfreeze them, or remove products you no longer stock on the Products page.
        Each removal makes room for a frozen one.
      </p>
    </section>
  );
}

export default OverPlanBanner;
