import { Body, Controller, Delete, ForbiddenException, Get, Param, ParseUUIDPipe, Patch, Post, Query, Req } from '@nestjs/common';
import { Roles } from '../auth/decorators';
import { AuthedRequest } from '../common/types';
import { parse } from '../common/zod';
import { ChannelsService, createChannelSchema, updateChannelSchema } from './channels.service';

@Controller('channels')
export class ChannelsController {
  constructor(private readonly channels: ChannelsService) {}

  @Roles('owner', 'admin', 'agent') @Get()
  list(@Req() req: AuthedRequest) {
    return this.channels.list(req.user.tenantId);
  }

  @Roles('owner', 'admin') @Post()
  create(@Req() req: AuthedRequest, @Body() body: unknown) {
    return this.channels.create(req.user.tenantId, parse(createChannelSchema, body), req.user.userId);
  }

  @Roles('owner', 'admin') @Patch(':id')
  update(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    return this.channels.update(req.user.tenantId, id, parse(updateChannelSchema, body), req.user.userId);
  }

  @Roles('owner', 'admin') @Delete(':id')
  remove(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Query('purge') purge: unknown) {
    if (purge === 'true') {
      if (req.user.role !== 'owner') throw new ForbiddenException();
      return this.channels.purge(req.user.tenantId, id, req.user.userId);
    }
    return this.channels.remove(req.user.tenantId, id, req.user.userId);
  }
}
