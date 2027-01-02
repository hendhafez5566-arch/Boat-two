import { BadRequestException, Body, Controller, Get, NotFoundException, Param, ParseUUIDPipe, Post, Req } from '@nestjs/common';
import { z } from 'zod';
import { Roles } from '../auth/decorators';
import { AuthedRequest } from '../common/types';
import { parse } from '../common/zod';
import { DatabaseService } from '../database/database.service';
import { GRAPH } from '../messaging/adapters/adapter';
import { ChannelsService } from '../messaging/channels.service';

const catalogId = z.string().regex(/^\d{1,30}$/);
const product = z.object({
  retailer_id: z.string().trim().min(1).max(80),
  name: z.string().trim().min(1).max(120),
  description: z.string().default(''),
  price: z.union([z.number().int().nonnegative().max(999_999_999_999_999), z.string().regex(/^\d{1,15}$/)]),
  currency: z.string().regex(/^[A-Z]{3}$/),
  image_url: z.string().optional().nullable(),
  url: z.string().optional().nullable(),
});
const page = z.object({ data: z.array(z.unknown()), paging: z.object({
  next: z.string().optional(), cursors: z.object({ after: z.string().max(4096).optional() }).optional(),
}).optional() });

function httpsLink(value?: string | null) {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : null;
  } catch { return null; }
}

@Controller('commerce/meta-catalog/:channelId')
@Roles('owner', 'admin')
export class MetaCatalogController {
  constructor(private db: DatabaseService, private channels: ChannelsService) {}

  private async channel(tenant: string, id: string) {
    const row = await this.db.withTenant(tenant, async c => (await c.query(
      "SELECT * FROM channels WHERE id=$1 AND deleted_at IS NULL AND type='whatsapp'", [id],
    )).rows[0]);
    if (!row) throw new NotFoundException('WhatsApp channel unavailable');
    return row;
  }

  private async read(path: string, token: string, query: URLSearchParams) {
    let response: Response;
    try {
      response = await fetch(GRAPH + path + '?' + query, {
        headers: { Authorization: 'Bearer ' + token },
        redirect: 'error', signal: AbortSignal.timeout(12000),
      });
    } catch {
      throw new BadRequestException('Meta catalog did not respond. Retry the request.');
    }
    const data = await response.json().catch(() => null);
    const result = page.safeParse(data);
    if (!response.ok || !result.success)
      throw new BadRequestException('Meta catalog request failed. Check catalog access and permissions.');
    return result.data;
  }

  @Get()
  async status(@Req() req: AuthedRequest, @Param('channelId', ParseUUIDPipe) id: string) {
    const row = await this.channel(req.user.tenantId, id);
    return row.settings?.metaCatalog ?? null;
  }

  @Post('link')
  async link(@Req() req: AuthedRequest, @Param('channelId', ParseUUIDPipe) id: string, @Body() input: unknown) {
    const { id: selected } = parse(z.object({ id: catalogId.nullable() }).strict(), input);
    const tenant = req.user.tenantId;
    const row = await this.channel(tenant, id);
    if (selected) await this.verify(row, selected);
    const settings = selected ? { id: selected, verifiedAt: new Date().toISOString() } : null;
    await this.db.withTenant(tenant, c => c.query(
      "UPDATE channels SET settings=COALESCE(settings,'{}'::jsonb)||jsonb_build_object('metaCatalog',$2::jsonb) WHERE id=$1",
      [id, JSON.stringify(settings)],
    ));
    return settings;
  }

  private async verify(row: Awaited<ReturnType<MetaCatalogController['channel']>>, id: string) {
    const { wabaId, accessToken } = this.channels.credentials(row);
    if (row.status !== 'active' || !catalogId.safeParse(wabaId).success || !accessToken)
      throw new BadRequestException('Connect and authorize WhatsApp Business first');
    const result = await this.read('/' + wabaId + '/product_catalogs', accessToken, new URLSearchParams({ fields: 'id', limit: '100' }));
    if (!result.data.some(item => item && typeof item === 'object' && 'id' in item && item.id === id))
      throw new BadRequestException('Link this catalog to the WhatsApp Business account in Meta first');
    return accessToken;
  }

  @Post('publish-product')
  async publishProduct(@Req() req: AuthedRequest, @Param('channelId', ParseUUIDPipe) id: string, @Body() input: unknown) {
    const { sku } = parse(z.object({ sku: z.string().trim().min(1).max(80) }).strict(), input);
    const tenant = req.user.tenantId;
    const row = await this.channel(tenant, id);
    const selected = parse(catalogId, row.settings?.metaCatalog?.id);
    const record = await this.db.withTenant(tenant, async c => (await c.query(
      'SELECT *,updated_at::text AS revision FROM catalog_products WHERE tenant_id=$1 AND sku=$2 AND source_id IS NULL AND NOT archived',
      [tenant, sku],
    )).rows[0]);
    if (!record || (record.catalog_id && record.catalog_id !== selected))
      throw new BadRequestException('Select an internal product available to this catalog');
    const image = httpsLink(record.image_url);
    const url = httpsLink(record.link_url);
    if (!image || !url || !record.description?.trim() || record.checkout?.kind === 'quote' || record.checkout?.kind === 'appointment')
      throw new BadRequestException('Publishing requires a priced product with a description, HTTPS image and HTTPS product page');
    const token = await this.verify(row, selected);
    const retailerId = record.retailer_id || record.sku;
    try {
      const response = await fetch(GRAPH + '/' + selected + '/products', {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(12000),
        headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          retailer_id: retailerId, name: record.name, description: record.description,
          price: record.price_cents, currency: record.currency, image_url: image, url,
          availability: record.checkout?.stock === 0 ? 'out of stock' : 'in stock',
          condition: 'new', allow_upsert: true,
        }),
      });
      const result = await response.json();
      if (!response.ok || typeof result?.id !== 'string') throw new Error('Provider rejected product');
    } catch {
      throw new BadRequestException('Meta product update could not be verified. Check permissions and product details, then retry.');
    }
    await this.db.withTenant(tenant, async c => {
      const current = await c.query(
        "SELECT 1 FROM channels WHERE id=$1 AND deleted_at IS NULL AND settings->'metaCatalog'->>'id'=$2 FOR UPDATE", [id, selected],
      );
      if (!current.rowCount) throw new BadRequestException('The catalog link changed during publication');
      const updated = await c.query(
        'UPDATE catalog_products SET catalog_id=$2,retailer_id=$3 WHERE id=$1 AND updated_at::text=$4',
        [record.id, selected, retailerId, record.revision],
      );
      if (!updated.rowCount) throw new BadRequestException('Product changed during publication. Retry with its current details.');
      await c.query(
        "UPDATE channels SET settings=jsonb_set(settings,'{metaCatalog,lastPublishedAt}',to_jsonb(now())) WHERE id=$1",
        [id],
      );
    });
    return { retailerId };
  }

  @Post('import')
  async import(@Req() req: AuthedRequest, @Param('channelId', ParseUUIDPipe) id: string) {
    const tenant = req.user.tenantId;
    const row = await this.channel(tenant, id);
    const selected = parse(catalogId, row.settings?.metaCatalog?.id);
    const token = await this.verify(row, selected);
    const fields = 'retailer_id,name,description,price,currency,image_url,url';
    const query = new URLSearchParams({ fields, limit: '100' });
    const items: unknown[] = [];
    const seen = new Set<string>();
    for (;;) {
      const response = await this.read('/' + selected + '/products', token, query);
      items.push(...response.data);
      if (!response.paging?.next) break;
      const after = response.paging.cursors?.after;
      if (!after || seen.has(after) || seen.size >= 19)
        throw new BadRequestException('Meta catalog exceeds the import limit or supplied an invalid cursor');
      seen.add(after);
      query.set('after', after);
    }
    return this.db.withTenant(tenant, async c => {
      const current = await c.query(
        "SELECT 1 FROM channels WHERE id=$1 AND deleted_at IS NULL AND settings->'metaCatalog'->>'id'=$2 FOR UPDATE", [id, selected],
      );
      if (!current.rowCount) throw new BadRequestException('The catalog link changed during import');
      let synced = 0;
      for (const item of items) {
        const parsed = product.safeParse(item);
        if (!parsed.success) continue;
        const p = parsed.data;
        const result = await c.query(
          `INSERT INTO catalog_products(tenant_id,sku,name,description,price_cents,currency,image_url,link_url,catalog_id,retailer_id)
           VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$2)
           ON CONFLICT(tenant_id,sku) DO UPDATE SET
             catalog_id=EXCLUDED.catalog_id,retailer_id=EXCLUDED.retailer_id,
             name=CASE WHEN catalog_products.catalog_id=EXCLUDED.catalog_id THEN EXCLUDED.name ELSE catalog_products.name END,
             description=CASE WHEN catalog_products.catalog_id=EXCLUDED.catalog_id THEN EXCLUDED.description ELSE catalog_products.description END,
             price_cents=CASE WHEN catalog_products.catalog_id=EXCLUDED.catalog_id THEN EXCLUDED.price_cents ELSE catalog_products.price_cents END,
             currency=CASE WHEN catalog_products.catalog_id=EXCLUDED.catalog_id THEN EXCLUDED.currency ELSE catalog_products.currency END,
             image_url=CASE WHEN catalog_products.catalog_id=EXCLUDED.catalog_id THEN EXCLUDED.image_url ELSE catalog_products.image_url END,
             link_url=CASE WHEN catalog_products.catalog_id=EXCLUDED.catalog_id THEN EXCLUDED.link_url ELSE catalog_products.link_url END,
             updated_at=clock_timestamp()
           WHERE catalog_products.source_id IS NULL AND NOT catalog_products.archived
             AND (catalog_products.catalog_id IS NULL OR catalog_products.catalog_id=EXCLUDED.catalog_id)
             AND (catalog_products.retailer_id IS NULL OR catalog_products.retailer_id=EXCLUDED.retailer_id)`,
          [tenant,p.retailer_id,p.name,p.description.slice(0,1000),p.price,p.currency,httpsLink(p.image_url),httpsLink(p.url),selected],
        );
        synced += result.rowCount ?? 0;
      }
      const status = { ...row.settings.metaCatalog, id: selected, verifiedAt: new Date().toISOString(), synced, skipped: items.length - synced };
      await c.query("UPDATE channels SET settings=jsonb_set(settings,'{metaCatalog}',$2::jsonb) WHERE id=$1", [id, JSON.stringify(status)]);
      return status;
    });
  }
}
