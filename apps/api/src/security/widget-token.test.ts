import { test } from 'node:test';
import assert from 'node:assert/strict';
import { signWidgetToken, verifyWidgetToken, WIDGET_TOKEN_LIFETIME_SECONDS } from './widget-token';

test('widget tokens are typed, time limited, and bound to independent key, channel and visitor', () => {
  const secret = 'synthetic-widget-key-'.repeat(2);
  const appKey = 'synthetic-application-key-'.repeat(2);
  const now = 1_700_000_000;
  const expires = now + WIDGET_TOKEN_LIFETIME_SECONDS;
  assert.equal(WIDGET_TOKEN_LIFETIME_SECONDS, 43200);
  const token = signWidgetToken(secret, 'channel-a', 'visitor-a', expires);
  assert.match(token, /^w1\.\d{10}\.[a-f0-9]{64}$/);
  const verify = (value: string, at = now) => verifyWidgetToken(secret, 'channel-a', 'visitor-a', value, at);
  assert.equal(verify(token), true);
  assert.equal(verify(token, expires - 1), true);
  assert.equal(verify(token, expires), false);
  assert.equal(verify(token, expires + 1), false);
  assert.equal(verify(signWidgetToken(appKey, 'channel-a', 'visitor-a', expires)), false);
  assert.equal(verifyWidgetToken(secret, 'channel-b', 'visitor-a', token, now), false);
  assert.equal(verifyWidgetToken(secret, 'channel-a', 'visitor-b', token, now), false);
  for (const invalid of [token.slice(3), token.slice(0, -1), 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ4In0.signature', token + '.', token.replace('w1.', 'w2.')])
    assert.equal(verify(invalid), false);
});
