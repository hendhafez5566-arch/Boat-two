import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Req,
  Query,
} from '@nestjs/common';
import { z } from 'zod';
import { Roles } from '../auth/decorators';
import { AuthedRequest } from '../common/types';
import { parse } from '../common/zod';
import { createFlowSchema, graphSchema, testFlowSchema, updateFlowSchema, flowTransferSchema } from './flow-schemas';
import { FlowsService } from './flows.service';
import { FlowGraph } from './engine';

const reportPage=z.object({q:z.string().trim().max(200).default(''),status:z.string().max(40).default(''),page:z.coerce.number().int().min(1).max(100000).default(1),limit:z.coerce.number().int().min(1).max(100).default(50)});
@Controller('flows')
export class FlowsController {
  constructor(private readonly flows: FlowsService) {}

  @Get()
  list(@Req() req: AuthedRequest) {
    return this.flows.list(req.user.tenantId);
  }

  @Get('templates')
  templates(@Query() query: unknown) {
    const { language } = parse(z.object({ language: z.enum(['ar', 'en']).default('ar') }), query);
    return this.flows.templates(language);
  }

  @Roles('owner', 'admin')
  @Post('import')
  importFlow(@Req() req: AuthedRequest, @Body() body: unknown) {
    return this.flows.importFlow(req.user.tenantId, req.user.userId, parse(flowTransferSchema, body));
  }

  @Roles('owner', 'admin')
  @Get(':id/export')
  exportFlow(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    return this.flows.exportFlow(req.user.tenantId, id);
  }

  @Get(':id/stats')
  stats(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    return this.flows.stats(req.user.tenantId, id);
  }

  @Roles('owner', 'admin')
  @Get(':id/errors')
  errors(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    return this.flows.errors(req.user.tenantId,id);
  }

  @Roles('owner','admin') @Get(':id/errors/index')
  errorIndex(@Req() req:AuthedRequest,@Param('id',ParseUUIDPipe) id:string,@Query() query:unknown){return this.flows.errorIndex(req.user.tenantId,id,parse(reportPage,query));}
  @Roles('owner','admin') @Get(':id/input-report/index')
  inputReportIndex(@Req() req:AuthedRequest,@Param('id',ParseUUIDPipe) id:string,@Query() query:unknown){return this.flows.inputReportIndex(req.user.tenantId,id,parse(reportPage,query));}
  @Get(':id/versions/index')
  versionIndex(@Req() req:AuthedRequest,@Param('id',ParseUUIDPipe) id:string,@Query() query:unknown){return this.flows.versionIndex(req.user.tenantId,id,parse(reportPage,query));}
  @Get(':id/button-stats')
  buttonStats(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    return this.flows.buttonStats(req.user.tenantId, id);
  }

  @Roles('owner', 'admin')
  @Get(':id/input-report')
  inputReport(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    return this.flows.inputReport(req.user.tenantId, id);
  }

  @Get(':id/versions')
  versions(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    return this.flows.versions(req.user.tenantId, id);
  }

  @Roles('owner', 'admin')
  @Post(':id/versions/:versionId/restore')
  restore(
    @Req() req: AuthedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('versionId', ParseUUIDPipe) versionId: string,
    @Body() body: unknown,
  ) {
    return this.flows.restore(
      req.user.tenantId,
      id,
      versionId,
      parse(z.object({ expectedUpdatedAt: z.string().datetime().optional() }).default({}), body)
        .expectedUpdatedAt,
    );
  }

  // Draft graphs may contain private integration credentials.
  @Roles('owner', 'admin')
  @Get(':id')
  get(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    return this.flows.get(req.user.tenantId, id);
  }

  @Roles('owner', 'admin')
  @Post()
  create(@Req() req: AuthedRequest, @Body() body: unknown) {
    return this.flows.create(req.user.tenantId, req.user.userId, parse(createFlowSchema, body));
  }

  @Roles('owner', 'admin')
  @Patch(':id')
  update(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    return this.flows.update(req.user.tenantId, id, parse(updateFlowSchema, body));
  }

  /** تحقق من رسم بياني (بدون حفظ) لعرض الأخطاء في المحرر */
  @Post('validate')
  validate(@Body() body: unknown) {
    return this.flows.validate(parse(graphSchema, body) as unknown as FlowGraph);
  }

  @Roles('owner', 'admin')
  @Post(':id/publish')
  publish(
    @Req() req: AuthedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
  ) {
    return this.flows.publish(
      req.user.tenantId,
      req.user.userId,
      id,
      parse(z.object({ expectedUpdatedAt: z.string().datetime().optional() }).default({}), body)
        .expectedUpdatedAt,
    );
  }

  @Roles('owner', 'admin')
  @Post(':id/unpublish')
  unpublish(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    return this.flows.unpublish(req.user.tenantId, id);
  }

  @Roles('owner', 'admin')
  @Post(':id/duplicate')
  duplicate(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    return this.flows.duplicate(req.user.tenantId, req.user.userId, id);
  }

  @Roles('owner','admin')
  @Post(':id/reset-actions')
  resetActions(@Req() req:AuthedRequest,@Param('id',ParseUUIDPipe) id:string,@Body() body:unknown){const input=parse(z.object({confirm:z.literal(true),expectedUpdatedAt:z.string().datetime()}),body);return this.flows.resetActions(req.user.tenantId,id,input.expectedUpdatedAt);}

  @Roles('owner', 'admin')
  @Post(':id/test')
  test(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    return this.flows.test(req.user.tenantId, id, parse(testFlowSchema, body));
  }

  @Roles('owner', 'admin')
  @Delete(':id')
  remove(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    return this.flows.remove(req.user.tenantId, id);
  }
}
