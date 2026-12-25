const providers = ['graph', 'anthropic', 'embeddings'] as const;
const outcomes = ['success', 'rate_limited', 'client_error', 'server_error', 'timeout', 'network_error'] as const;
type Provider = (typeof providers)[number];
type Outcome = (typeof outcomes)[number];

const counts = new Map<string, number>(providers.flatMap((provider) =>
  outcomes.map((outcome) => [`provider_${provider}_${outcome}_total`, 0] as const),
));

function record(provider: Provider, outcome: Outcome) {
  const key = `provider_${provider}_${outcome}_total`;
  counts.set(key, (counts.get(key) ?? 0) + 1);
}

export function providerCounts() {
  return Object.fromEntries(counts);
}

export async function observedFetch(provider: Provider, ...args: Parameters<typeof fetch>): Promise<Response> {
  try {
    const response = await fetch(...args);
    record(provider, response.ok ? 'success' : response.status === 429 ? 'rate_limited'
      : response.status >= 500 ? 'server_error' : 'client_error');
    return response;
  } catch (error) {
    record(provider, error instanceof Error && ['TimeoutError', 'AbortError'].includes(error.name) ? 'timeout' : 'network_error');
    throw error;
  }
}

let stripeBillingAuditFailures = 0;

export function recordStripeBillingAuditFailure() {
  stripeBillingAuditFailures++;
}

export function stripeBillingAuditFailureCount() {
  return stripeBillingAuditFailures;
}
