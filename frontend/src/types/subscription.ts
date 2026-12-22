import type { TierLevel } from '@shared/subscription-types';

export type { TierLevel };

/** The API passes the stored Stripe status through, or `expired` when there is no row. */
export type SubscriptionStatus =
  | 'active'
  | 'canceled'
  | 'cancelled'
  | 'past_due'
  | 'trialing'
  | 'unpaid'
  | 'paused'
  | 'incomplete'
  | 'incomplete_expired'
  | 'expired';

export type BillingCycle = 'monthly' | 'annual';

export interface SubscriptionData {
  tierLevel: TierLevel;
  status: SubscriptionStatus;
  billingCycle: BillingCycle | null;
  currentPeriodEnd: string | null;
  cancelAtPeriodEnd?: boolean;
}

export interface UsageData {
  skus: { current: number; limit: number | null };
  users: { current: number; limit: number };
  storage: { current: number; limit: number };
  inventoryItems: { current: number; limit: number | null };
}

export interface TierFeature {
  name: string;
  free: boolean | string;
  starter: boolean | string;
  professional: boolean | string;
  enterprise: boolean | string;
  premium: boolean | string;
  concierge: boolean | string;
}
