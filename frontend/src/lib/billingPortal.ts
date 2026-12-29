import { buildApiUrl } from './api.service';

export function requestBillingPortalSession(authToken: string | null | undefined) {
  return fetch(buildApiUrl('/subscription/create-portal-session'), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${authToken}`,
    },
    body: JSON.stringify({ returnUrl: window.location.href }),
  });
}

/** Send the browser to the Stripe portal, where an existing subscription changes plan. */
export async function redirectToBillingPortal(authToken: string | null | undefined) {
  const response = await requestBillingPortalSession(authToken);
  if (!response.ok) {
    throw new Error('Unable to open the billing portal. Please try again.');
  }
  const { url } = await response.json();
  if (typeof url !== 'string') {
    throw new Error('Unable to open the billing portal. Please try again.');
  }
  window.location.href = url;
}
