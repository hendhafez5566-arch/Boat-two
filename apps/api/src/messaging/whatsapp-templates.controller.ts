import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Post, Query, Req } from '@nestjs/common';
import { Roles } from '../auth/decorators';
import { AuthedRequest } from '../common/types';
import { parse } from '../common/zod';
import { draftSchema, templateFilter, WhatsAppTemplatesService } from './whatsapp-templates.service';

@Controller('whatsapp/templates')
export class WhatsAppTemplatesController {
  constructor(private readonly templates: WhatsAppTemplatesService) {}

  @Roles('owner', 'admin', 'agent') @Get()
  list(@Req() req: AuthedRequest, @Query() query: unknown) {
    return this.templates.list(req.user.tenantId, parse(templateFilter, query));
  }

  @Roles('owner', 'admin') @Post()
  create(@Req() req: AuthedRequest, @Body() body: unknown) {
    return this.templates.create(req.user.tenantId, req.user.userId, parse(draftSchema, body));
  }

  @Roles('owner', 'admin') @Post(':id/submit')
  submit(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    return this.templates.submit(req.user.tenantId, req.user.userId, id);
  }

  @Roles('owner', 'admin') @Post(':id/sync')
  sync(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    return this.templates.sync(req.user.tenantId, req.user.userId, id);
  }

  @Roles('owner', 'admin') @Delete(':id')
  remove(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    return this.templates.remove(req.user.tenantId, req.user.userId, id);
  }
}
