import { observedFetch } from '../../ops/provider-metrics';
import { MessageContent } from '../message-content';

export { GRAPH } from './graph-version';

export interface ChannelAdapter {
  /** يرسل الرسالة ويرجع معرّفها عند المزوّد */
  send(credentials: Record<string, string>, recipientId: string, content: MessageContent, deliveryKey: string): Promise<{ externalId: string | null }>;
}

export class GraphSendError extends Error {
  constructor(message: string, readonly status: number, readonly explicitRejection = false, readonly code?: number) { super(message); }
}

export async function graphPost(url: string, token: string, body: unknown) {
  const res = await observedFetch('graph', url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(20_000),
    redirect: 'error',
  });
  const data = (await res.json().catch(() => ({}))) as { error?: { message?: string; code?: number } } & Record<string, unknown>;
  if (!res.ok) throw new GraphSendError(data.error?.message ?? `Graph API error ${res.status}`, res.status, typeof data.error?.code === 'number', data.error?.code);
  return data;
}
