import { recordAudit } from '../workspace/audit.service';
import { Controller, Get, Query, Req, Res } from '@nestjs/common';
import { once } from 'node:events';
import type { Response } from 'express';
import { z } from 'zod';
import { Roles } from '../auth/decorators';
import type { AuthedRequest } from '../common/types';
import { parse } from '../common/zod';
import { DatabaseService } from '../database/database.service';
import { csvRow } from './csv';

const date = z.union([z.string().date(), z.string().datetime({ offset: true })]);
const dates = z.object({ from: date.optional(), to: date.optional() }).refine(
  ({ from, to }) => !from || !to || Date.parse(from) < Date.parse(to),
  { message: 'from must precede to' },
);

@Controller('export')
@Roles('owner', 'admin')
export class ExportController {
  constructor(private readonly db: DatabaseService) {}

  @Get('conversations.csv')
  conversations(@Req() req: AuthedRequest, @Res() response: Response) {
    return this.stream(req, response, 'conversations', [
      'conversation id', 'channel', 'contact name', 'contact phone', 'created_at',
      'last_message_at', 'handled_by', 'assigned_to', 'message_count',
    ], `
      SELECT cv.id, ch.name, ct.name, ct.phone, cv.created_at, cv.last_message_at,
             cv.handled_by, cv.assigned_to,
             (SELECT count(*) FROM messages m WHERE m.conversation_id = cv.id)
      FROM conversations cv
      JOIN channels ch ON ch.id = cv.channel_id
      JOIN contacts ct ON ct.id = cv.contact_id
      ORDER BY cv.id
    `, []);
  }

  @Get('messages.csv')
  messages(@Req() req: AuthedRequest, @Res() response: Response, @Query() query: unknown) {
    const { from, to } = parse(dates, query);
    return this.stream(req, response, 'messages', [
      'conversation_id', 'seq', 'direction', 'sender_type', 'type', 'text', 'status', 'created_at',
    ], `
      SELECT conversation_id, seq, direction, sender_type, type, content->>'text', status, created_at
      FROM messages
      WHERE ($1::timestamptz IS NULL OR created_at >= $1)
        AND ($2::timestamptz IS NULL OR created_at < $2)
      ORDER BY conversation_id, seq
    `, [from ? new Date(from).toISOString() : null, to ? new Date(to).toISOString() : null]);
  }

  private async stream(
    req: AuthedRequest, response: Response, name: string, headers: string[],
    sql: string, params: (string | null)[],
  ) {
    const abort = new AbortController();
    const onClose = () => abort.abort();
    response.once('close', onClose);
    const write = async (chunk: string) => {
      abort.signal.throwIfAborted();
      if (!response.write(chunk)) await once(response, 'drain', { signal: abort.signal });
    };

    try {
      await this.db.withTenant(req.user.tenantId, async (client) => {
        await client.query(`DECLARE tenant_export NO SCROLL CURSOR FOR ${sql}`, params);
        response.set({
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': `attachment; filename="${name}.csv"`,
          'Cache-Control': 'no-store',
        });
        await write('\uFEFF' + csvRow(headers));
        for (;;) {
          abort.signal.throwIfAborted();
          const { rows } = await client.query<(string | number | Date | null)[]>({
            text: 'FETCH FORWARD 250 FROM tenant_export',
            rowMode: 'array',
          });
          if (rows.length === 0) break;
          await write(rows.map(csvRow).join(''));
        }
        await client.query('CLOSE tenant_export');
        await recordAudit(client, req.user.userId, 'export.downloaded', 'export', name);
      });
      response.end();
    } catch (error) {
      if (abort.signal.aborted) return;
      if (!response.headersSent) throw error;
      response.destroy(error instanceof Error ? error : undefined);
    } finally {
      response.off('close', onClose);
    }
  }
}
