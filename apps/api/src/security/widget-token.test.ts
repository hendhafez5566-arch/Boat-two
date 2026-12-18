import assert from 'node:assert/strict';
import { test } from 'node:test';
import { signWidgetToken, verifyWidgetToken } from './widget-token';

test('widget sessions enforce the separate key, scope, expiry and renewal grace', () => {
  const key = 'synthetic-widget-key';
  const token = signWidgetToken(key, 'channel', 'visitor', 102);
  assert.equal(verifyWidgetToken(key, 'channel', 'visitor', token, 101), true);
  assert.equal(verifyWidgetToken('synthetic-jwt-key', 'channel', 'visitor', token, 101), false);
  assert.equal(verifyWidgetToken(key, 'other', 'visitor', token, 101), false);
  assert.equal(verifyWidgetToken(key, 'channel', 'other', token, 101), false);
  assert.equal(verifyWidgetToken(key, 'channel', 'visitor', token, 102), false);
  assert.equal(verifyWidgetToken(key, 'channel', 'visitor', token, 102, 2), true);
  assert.equal(verifyWidgetToken(key, 'channel', 'visitor', token, 104, 2), false);
});
