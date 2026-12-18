import { createHmac, timingSafeEqual } from 'node:crypto';

export const widgetTokenLifetime = 12 * 60 * 60;

export function signWidgetToken(secret: string, channel: string, visitor: string, expires: number) {
  const proof = createHmac('sha256', secret).update(`widget:${channel}:${visitor}:${expires}`).digest('hex');
  return `${expires}.${proof}`;
}

export function verifyWidgetToken(
  secret: string, channel: string, visitor: string, token: string, now: number, grace = 0,
) {
  const match = /^(\d{1,12})\.[a-f0-9]{64}$/.exec(token);
  if (!match) return false;
  const expires = Number(match[1]);
  if (expires + grace <= now) return false;
  const expected = signWidgetToken(secret, channel, visitor, expires);
  return expected.length === token.length && timingSafeEqual(Buffer.from(expected), Buffer.from(token));
}
