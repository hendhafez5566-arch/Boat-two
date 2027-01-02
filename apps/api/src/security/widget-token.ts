import { createHmac, timingSafeEqual } from 'node:crypto';

export const WIDGET_TOKEN_LIFETIME_SECONDS = 12 * 60 * 60;

export function signWidgetToken(secret: string, channelId: string, visitorId: string, expires: number): string {
  const mac = createHmac('sha256', secret).update(`widget:v1:${channelId}:${visitorId}:${expires}`).digest('hex');
  return `w1.${expires}.${mac}`;
}

export function verifyWidgetToken(secret: string, channelId: string, visitorId: string, given: string, now: number): boolean {
  if (!/^w1\.\d{1,12}\.[a-f0-9]{64}$/.test(given)) return false;
  const expires = Number(given.split('.')[1]);
  if (expires <= now) return false;
  const expected = Buffer.from(signWidgetToken(secret, channelId, visitorId, expires));
  const actual = Buffer.from(given);
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}
