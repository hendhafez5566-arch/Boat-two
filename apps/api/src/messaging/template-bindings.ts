import { BadRequestException } from '@nestjs/common';
import type { PoolClient } from 'pg';

const paths = ['contact.name', 'company.name', 'channel.name', 'order.id', 'order.status', 'order.total', 'order.currency', 'booking.id', 'booking.date', 'booking.time', 'booking.service', 'booking.timezone'] as const;
type StandardBinding = (typeof paths)[number];
type Binding = StandardBinding | `contact.field:${string}`;
const TOKEN = /^\{\{\s*([a-z.]+)\s*\}\}$/;
const CUSTOM = /^\{\{\s*contact\.field:([a-z][a-z0-9_]{0,99})\s*\}\}$/;

export function templateBinding(value: string): Binding | undefined {
  const raw = value.trim();
  const standard = TOKEN.exec(raw)?.[1];
  if (standard && (paths as readonly string[]).includes(standard)) return standard as StandardBinding;
  const custom = CUSTOM.exec(raw);
  return custom ? `contact.field:${custom[1]}` : undefined;
}

export function validateTemplateBindings(values: string[]) {
  for (const value of values) {
    if (/\{\{|\}\}/.test(value) && !templateBinding(value))
      throw new BadRequestException({
        code: 'TEMPLATE_BINDING_INVALID',
        message: 'Use a supported field by itself or enter a literal template value',
      });
  }
}

export async function conversationTemplateFields(
  c: PoolClient,
  conversationId: string,
  includeOrder: boolean,
  customKeys: string[] = [],
  includeBooking = false,
) {
  const result = await c.query<{
    name: string;
    attributes: Record<string, unknown> | null;
    contact_id: string;
    channel_id: string;
    company_name: string;
    channel_name: string;
    tenant_id: string;
  }>(
    `SELECT ct.name,ct.attributes,ct.id AS contact_id,cv.channel_id,cv.tenant_id,co.name AS company_name,ch.name AS channel_name
      FROM conversations cv
      JOIN contacts ct ON ct.id=cv.contact_id AND ct.tenant_id=cv.tenant_id
      JOIN tenants co ON co.id=cv.tenant_id
      JOIN channels ch ON ch.id=cv.channel_id AND ch.tenant_id=cv.tenant_id
      WHERE cv.id=$1 AND ct.archived_at IS NULL AND ct.merged_into_id IS NULL`,
    [conversationId],
  );
  const contact = result.rows[0];
  if (!contact) return {};
  const fields: Partial<Record<Binding, string>> = {
    'contact.name': contact.name,
    'company.name': contact.company_name,
    'channel.name': contact.channel_name,
  };
  const attrs = contact.attributes ?? {};
  for (const key of new Set(customKeys)) {
    const field: Binding = `contact.field:${key}`;
    if (!Object.prototype.hasOwnProperty.call(attrs, key)) continue;
    const value = attrs[key];
    // Never stringify JSON objects, arrays, or null into outbound messages.
    if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
      const rendered = String(value).trim();
      if (rendered && rendered.length <= 1024) fields[field] = rendered;
    }
  }
  if (includeOrder) {
    const orders = await c.query<{ id: string; status: string; total_cents: string | null; currency: string | null }>(
      `SELECT id,status,snapshot->>'totalCents' AS total_cents,snapshot->>'currency' AS currency FROM commerce_orders WHERE tenant_id=$1 AND contact_id=$2
       AND request->'origin'->>'conversationId'=$3 AND request->'origin'->>'channelId'=$4
       ORDER BY created_at DESC,id DESC LIMIT 2`,
      [contact.tenant_id, contact.contact_id, conversationId, contact.channel_id],
    );
    // A conversation with multiple orders has no unambiguous order to mention.
    if (orders.rows.length === 1) {
      fields['order.id'] = orders.rows[0].id;
      const order = orders.rows[0];
      fields['order.status'] = order.status;
      if (order.currency && /^[A-Z]{3}$/.test(order.currency)) {
        fields['order.currency'] = order.currency;
        if (order.total_cents && /^\d{1,24}$/.test(order.total_cents)) {
          const cents = order.total_cents.padStart(3, '0');
          fields['order.total'] = cents.slice(0, -2) + '.' + cents.slice(-2);
        }
      }
    }
  }
  if (includeBooking) {
    const bookings = await c.query<{id:string; starts_at: Date | string; service_name:string; timezone:string}>(
      `SELECT a.id,a.starts_at,s.name AS service_name,s.timezone
        FROM appointments a JOIN appointment_services s ON (a.tenant_id,a.service_id)=(s.tenant_id,s.id)
        WHERE a.tenant_id=$1 AND a.contact_id=$2 AND a.status='confirmed' AND a.starts_at>=now()
        ORDER BY a.starts_at,a.id LIMIT 2`, [contact.tenant_id,contact.contact_id]);
    if (bookings.rows.length === 1) {
      const booking = bookings.rows[0];
      const start = booking.starts_at instanceof Date ? booking.starts_at : new Date(booking.starts_at);
      try {
        const parts = new Intl.DateTimeFormat('en-GB', {timeZone: booking.timezone, year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(start);
        const get = (type:string) => parts.find(part => part.type === type)?.value ?? '';
        fields['booking.id'] = booking.id;
        fields['booking.service'] = booking.service_name;
        fields['booking.timezone'] = booking.timezone;
        fields['booking.date'] = get('day') + '/' + get('month') + '/' + get('year');
        fields['booking.time'] = get('hour') + ':' + get('minute');
      } catch { /* Invalid service timezone: do not guess a customer appointment time. */ }
    }
  }
  return fields;
}

export async function resolveTemplateBody(c: PoolClient, conversationId: string, values: string[]) {
  validateTemplateBindings(values);
  const bindings = values.map(templateBinding);
  if (!bindings.some(Boolean)) return values;
  const fields = await conversationTemplateFields(
    c,
    conversationId,
    bindings.some((key) => key?.startsWith('order.')),
    bindings.filter((key): key is Binding => !!key && key.startsWith('contact.field:')).map((key) => key.slice('contact.field:'.length)),
    bindings.some(key => key?.startsWith('booking.')),
  );
  return values.map((value, index) => {
    const field = bindings[index];
    if (!field) return value;
    const resolved = fields[field]?.trim();
    if (!resolved)
      throw new BadRequestException({
        code: 'TEMPLATE_BINDING_MISSING',
        message: 'Required template field is missing or the order or appointment is ambiguous',
        field,
      });
    return resolved;
  });
}
