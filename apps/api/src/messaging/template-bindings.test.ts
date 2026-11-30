import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { PoolClient } from 'pg';
import { resolveTemplateBody, validateTemplateBindings } from './template-bindings';

function fixture(orders: { id: string; status: string; total_cents?: string | null; currency?: string; starts_at?: string; service_name?: string; timezone?: string }[], attributes: Record<string, unknown> = {}) {
  const queries: unknown[][] = [];
  const client = {
    query: async (_sql: string, params: unknown[]) => {
      queries.push(params);
      return {
        rows:
          queries.length === 1
            ? [
                {
                  name: 'QA Guest',
                  attributes,
                  contact_id: 'contact',
                  channel_id: 'channel',
                  company_name: 'QA Company',
                  channel_name: 'QA WhatsApp',
                  tenant_id: 'tenant',
                },
              ]
            : orders,
      };
    },
  } as unknown as PoolClient;
  return { client, queries };
}
test('template bindings resolve the customer and one unambiguous order in the conversation', async () => {
  const { client, queries } = fixture([{ id: 'order-qa', status: 'confirmed', total_cents: '501', currency: 'EGP' }]);
  assert.deepEqual(
    await resolveTemplateBody(client, 'conversation', [
      'prefix literal',
      '{{contact.name}}',
      '{{company.name}}',
      '{{channel.name}}',
      '{{order.id}}',
      '{{order.status}}',
      '{{order.total}}',
      '{{order.currency}}',
    ]),
    ['prefix literal', 'QA Guest', 'QA Company', 'QA WhatsApp', 'order-qa', 'confirmed', '5.01', 'EGP'],
  );
  assert.deepEqual(queries[1], ['tenant', 'contact', 'conversation', 'channel']);
});
test('missing or ambiguous order blocks delivery; unknown or embedded fields never interpolate', async () => {
  for (const orders of [
    [],
    [
      { id: '1', status: 'new' },
      { id: '2', status: 'confirmed' },
    ],
  ]) {
    await assert.rejects(
      resolveTemplateBody(fixture(orders).client, 'conversation', ['{{order.id}}']),
      /Required template field/,
    );
  }
  for (const invalid of ['{{contact.phone}}', 'Hello {{contact.name}}', '{{contact.attr.secret}}'])
    assert.throws(() => validateTemplateBindings([invalid]), /supported field by itself/);
});
test('literal parameters do not query customer records', async () => {
  const { client, queries } = fixture([]);
  assert.deepEqual(await resolveTemplateBody(client, 'conversation', ['QA-1400']), ['QA-1400']);
  assert.equal(queries.length, 0);
});

test('company-defined CRM fields resolve separately for each recipient', async () => {
  const template = ['{{contact.name}}', '{{contact.field:field_637573746f6d}}'];
  const alice = fixture([], { field_637573746f6d: 'Alpha' });
  const bob = fixture([], { field_637573746f6d: 'Beta' });
  assert.deepEqual(await resolveTemplateBody(alice.client, 'conversation-a', template), ['QA Guest', 'Alpha']);
  assert.deepEqual(await resolveTemplateBody(bob.client, 'conversation-b', template), ['QA Guest', 'Beta']);
  assert.equal(alice.queries.length, 1);
  assert.equal(bob.queries.length, 1);
});
test('missing, null, or object custom attributes fail closed instead of sending bad data', async () => {
  const template = ['{{contact.field:field_test}}'];
  for (const attrs of [{}, { field_test: null }, { field_test: { secret: true } }, { field_test: ' ' }]) {
    await assert.rejects(resolveTemplateBody(fixture([], attrs).client, 'conversation', template), /Required template field/);
  }
  assert.throws(() => validateTemplateBindings(['{{contact.field:__proto__}}']), /supported field by itself/);
  assert.throws(() => validateTemplateBindings(['{{contact.field:field_test}} trailing']), /supported field by itself/);
});

test('order total preserves zero and fails closed for unpriced or ambiguous orders', async () => {
  const zero = { id: 'one', status: 'new', total_cents: '0', currency: 'EGP' };
  assert.deepEqual(await resolveTemplateBody(fixture([zero]).client, 'conversation', ['{{order.total}}']), ['0.00']);
  for (const orders of [[{ ...zero, total_cents: null }], [{ ...zero, currency: 'invalid' }], [zero, { ...zero, id: 'two' }]]) {
    await assert.rejects(resolveTemplateBody(fixture(orders).client, 'conversation', ['{{order.total}}']), /Required template field/);
  }
});

test('booking fields use the service timezone for one confirmed upcoming appointment', async () => {
  const booking = {id:'booking-1',status:'confirmed',starts_at:'2026-12-10T08:00:00Z',service_name:'Consultation',timezone:'Africa/Cairo'};
  const {client,queries}=fixture([booking]);
  assert.deepEqual(await resolveTemplateBody(client,'conversation',['{{booking.id}}','{{booking.date}}','{{booking.time}}','{{booking.service}}','{{booking.timezone}}']),['booking-1','10/12/2026','10:00','Consultation','Africa/Cairo']);
  assert.deepEqual(queries[1],['tenant','contact']);
});
test('missing, multiple, or invalid-timezone appointments do not resolve', async () => {
  const booking={id:'one',status:'confirmed',starts_at:'2026-12-10T08:00:00Z',service_name:'Consultation',timezone:'Africa/Cairo'};
  for(const bookings of [[],[booking,{...booking,id:'two'}],[{...booking,timezone:'Invalid/Zone'}]]) {
    await assert.rejects(resolveTemplateBody(fixture(bookings).client,'conversation',['{{booking.date}}']),/Required template field/);
  }
});
