import { MarketingCommentsService } from '../messaging/marketing-comments.service';
import { OrderWorkflowsService, orderWorkflowSchema, workflowSource } from './order-workflows.service';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import { sniffMatches } from '../inbox/files/storage';
import { conversationOrderSchema, orderSchema, selectionSchema } from './checkout';
import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  ParseIntPipe,
  Res,
  UploadedFile,
  UseInterceptors,
  Patch,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import { z } from 'zod';
import { Roles } from '../auth/decorators';
import { AuthedRequest } from '../common/types';
import { parse } from '../common/zod';
import { CommerceService } from './commerce.service';
import { SocialService } from './social.service';
import {
  bookingSchema,
  categorySchema,
  productSchema,
  serviceSchema,
  socialSchema,
} from './contracts';
const commentRuleSchema = z.object({
  channelId: z.string().uuid(),
  name: z.string().trim().min(1).max(120),
  providerPostId: z.string().trim().max(100).regex(/^\d+(?:_\d+)?$/).optional(),
  keywords: z.array(z.string().trim().min(1).max(100)).max(20),
  exclusions: z.array(z.string().trim().min(1).max(100)).max(20),
  reply: z.string().trim().min(1).max(1000),
  replyVisibility: z.enum(['public','private']).default('public'),
  enabled: z.boolean(),
});

@Controller('commerce')
@Roles('owner', 'admin')
export class CommerceController {
  constructor(
    private commerce: CommerceService,
    private social: SocialService,
    private workflows: OrderWorkflowsService,
    private marketingComments: MarketingCommentsService,
  ) {}
  @Get('categories') categories(@Req() r: AuthedRequest) {
    return this.commerce.categories(r.user.tenantId);
  }
  @Post('categories') category(@Req() r: AuthedRequest, @Body() body: unknown) {
    const { name, parentId } = parse(categorySchema, body);
    return this.commerce.saveCategory(r.user.tenantId, name, undefined, parentId);
  }
  @Patch('categories/:id') renameCategory(
    @Req() r: AuthedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
  ) {
    const { name, parentId } = parse(categorySchema, body);
    return this.commerce.saveCategory(r.user.tenantId, name, id, parentId);
  }
  @Delete('categories/:id') removeCategory(
    @Req() r: AuthedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
  ) {
    parse(z.object({ confirm: z.literal(true) }), body);
    return this.commerce.removeCategory(r.user.tenantId, id);
  }
  @Post('categories/:id/duplicate') duplicateCategory(
    @Req() r: AuthedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
  ) {
    return this.commerce.duplicateCategory(r.user.tenantId, id, parse(categorySchema, body).name);
  }
  @Get('products') products(@Req() r: AuthedRequest) {
    return this.commerce.products(r.user.tenantId);
  }
  @Get('products/scope') productScope(@Req() r: AuthedRequest) {
    return this.commerce.productScope(r.user.tenantId);
  }
  @Get('products/page') productPage(@Req() r: AuthedRequest, @Query() query: unknown) {
    const input = parse(z.object({
      q: z.string().trim().max(120).default(''),
      category: z.union([z.uuid(), z.enum(['all', 'none'])]).default('all'),
      page: z.coerce.number().int().min(1).max(100_000).default(1),
    }), query);
    return this.commerce.productPage(r.user.tenantId, input.category, input.q, input.page);
  }
  @Get('products/:id')
  localProduct(@Req() r: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    return this.commerce.localProduct(r.user.tenantId, id);
  }
  @Post('products') product(@Req() r: AuthedRequest, @Body() body: unknown) {
    return this.commerce.saveProduct(r.user.tenantId, parse(productSchema, body));
  }
  @Patch('products/:id') updateProduct(
    @Req() r: AuthedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
  ) {
    return this.commerce.saveProduct(r.user.tenantId, parse(productSchema, body), id);
  }
  @Delete('products/:id') removeProduct(
    @Req() r: AuthedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
  ) {
    parse(z.object({ confirm: z.literal(true) }), body);
    return this.commerce.removeProduct(r.user.tenantId, id);
  }
  @Post('products/:id/archive') archiveProduct(
    @Req() r: AuthedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
  ) {
    parse(z.object({ confirm: z.literal(true) }), body);
    return this.commerce.archiveProduct(r.user.tenantId, id);
  }
  @Post('products/:id/preview') previewProduct(
    @Req() r: AuthedRequest,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.commerce
      .productContent(r.user.tenantId, id, false)
      .then((content) => ({ mock: true, sent: false, content }));
  }
  @Get('checkout/products/:id')
  checkoutProduct(@Req() r: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    return this.commerce.activeCheckoutProduct(r.user.tenantId, id);
  }
  @Post('checkout/quote') quote(@Req() r: AuthedRequest, @Body() body: unknown) {
    return this.commerce.quote(r.user.tenantId, parse(selectionSchema, body));
  }
  @Post('orders') createOrder(@Req() r: AuthedRequest, @Body() body: unknown) {
    return this.commerce.createOrder(r.user.tenantId, r.user.userId, parse(orderSchema, body));
  }
  @Post('orders/from-conversation')
  createConversationOrder(@Req() r: AuthedRequest, @Body() body: unknown) {
    return this.commerce.createConversationOrder(
      r.user.tenantId, r.user.userId, parse(conversationOrderSchema, body),
    );
  }
  @Get('order-workflows') workflowDefinitions(@Req() r: AuthedRequest) {
    return this.workflows.list(r.user.tenantId);
  }
  @Post('order-workflows') createWorkflow(@Req() r: AuthedRequest, @Body() body: unknown) {
    return this.workflows.save(r.user.tenantId, parse(orderWorkflowSchema, body));
  }
  @Patch('order-workflows/:id') editWorkflow(@Req() r: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    return this.workflows.save(r.user.tenantId, parse(orderWorkflowSchema, body), id);
  }
  @Delete('order-workflows/:id') archiveWorkflow(@Req() r: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    return this.workflows.archive(r.user.tenantId, id);
  }
  @Get('workflow-items/:source') workflowItems(@Req() r: AuthedRequest, @Param('source') source: string, @Query('q') q?: string) {
    return this.workflows.items(r.user.tenantId, parse(workflowSource, source), parse(z.string().trim().max(100).optional(), q));
  }
  @Get('workflow-items/:source/:id') workflowItem(@Req() r: AuthedRequest, @Param('source') source: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.workflows.state(r.user.tenantId, id, parse(workflowSource, source));
  }
  @Post('workflow-items/:source/:id') actOnWorkflowItem(
    @Req() r: AuthedRequest, @Param('source') source: string, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown,
  ) {
    return this.progressWorkflow(r, id, body, parse(workflowSource, source));
  }
  @Get('orders/:id/workflow') workflowState(@Req() r: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    return this.workflows.state(r.user.tenantId, id);
  }
  @Post('orders/:id/workflow') progressWorkflow(@Req() r: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown, source: z.infer<typeof workflowSource> = 'order') {
    const input = parse(z.discriminatedUnion('action', [
      z.object({ action: z.literal('start'), definitionId: z.string().uuid() }),
      z.object({ action: z.literal('advance'), revision: z.number().int().positive() }),
      z.object({ action: z.literal('reassign'), revision: z.number().int().positive(), userId: z.string().uuid() }),
    ]), body);
    return this.workflows.run(r.user.tenantId, r.user.userId, id, input, false, source);
  }
  @Get('orders/attention') orderAttention(@Req() r: AuthedRequest) {
    return this.commerce.orderAttention(r.user.tenantId);
  }
  @Get('customer-records/:id')
  customerRecords(@Req() r: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Query() query: unknown) {
    const { page, kind } = parse(z.object({
      page: z.coerce.number().int().min(1).max(100000).default(1),
      kind: z.enum(['orders','appointments']).default('orders'),
    }), query);
    return this.commerce.customerRecords(r.user.tenantId, id, page, kind);
  }
  @Get('orders/summary') orderSummary(@Req() r: AuthedRequest) {
    return this.commerce.orderSummary(r.user.tenantId);
  }
  @Get('orders') orders(@Req() r: AuthedRequest, @Query() query: unknown) {
    const { page, q, status } = parse(z.object({
      page: z.coerce.number().int().min(1).max(100000).default(1),
      q: z.string().trim().max(120).default(''),
      status: z.enum(['new', 'review', 'documents_required', 'processing', 'confirmed', 'completed', 'cancelled']).optional(),
    }), query);
    return this.commerce.orders(r.user.tenantId, page, q, status);
  }
  @Patch('orders/:id/status')
  orderStatus(@Req() r: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const { status } = parse(z.object({ status: z.enum(['review', 'documents_required', 'processing', 'confirmed', 'completed', 'cancelled']) }), body);
    return this.commerce.changeOrderStatus(r.user.tenantId, r.user.userId, id, status);
  }
  @Patch('orders/:id/assignee')
  @Roles('owner', 'admin')
  orderAssignee(@Req() r: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const { userId } = parse(z.object({ userId: z.string().uuid().nullable() }), body);
    return this.commerce.assignOrder(r.user.tenantId, id, userId);
  }
  @Get('orders/:id/history')
  orderHistory(@Req() r: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    return this.commerce.orderHistory(r.user.tenantId, id);
  }
  @Get('orders/:id/documents')
  documents(@Req() r: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    return this.commerce.orderDocuments(r.user.tenantId, id);
  }
  @Post('orders/:id/documents/:slot')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 2 * 1024 * 1024, files: 1 } }))
  uploadDocument(
    @Req() r: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Param('slot', ParseIntPipe) slot: number,
    @UploadedFile() file?: { originalname: string; mimetype: string; buffer: Buffer },
  ) {
    if (!file || !['application/pdf', 'image/jpeg', 'image/png'].includes(file.mimetype) ||
        !sniffMatches(file.mimetype, file.buffer))
      throw new BadRequestException('Choose a PDF, JPG, or PNG document');
    return this.commerce.uploadOrderDocument(r.user.tenantId, id, slot, file);
  }
  @Get('orders/:id/documents/:slot')
  async downloadDocument(
    @Req() r: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Param('slot', ParseIntPipe) slot: number,
    @Res() response: Response,
  ) {
    const document = await this.commerce.orderDocument(r.user.tenantId, id, slot);
    response.set({
      'Content-Type': document.mime, 'Content-Disposition': 'attachment', 'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; sandbox",
    }).send(Buffer.from(document.bytes));
  }
  @Get('services') services(@Req() r: AuthedRequest) {
    return this.commerce.services(r.user.tenantId);
  }
  @Post('services') service(@Req() r: AuthedRequest, @Body() body: unknown) {
    return this.commerce.saveService(r.user.tenantId, parse(serviceSchema, body));
  }
  @Get('appointments') appointments(@Req() r: AuthedRequest, @Query('id') id: unknown) {
    return this.commerce.bookings(r.user.tenantId, parse(z.string().uuid().optional(), id));
  }
  @Post('appointments') book(@Req() r: AuthedRequest, @Body() body: unknown) {
    return this.commerce.book(r.user.tenantId, parse(bookingSchema, body));
  }
  @Post('appointments/:id/cancel') cancel(
    @Req() r: AuthedRequest,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.commerce.cancel(r.user.tenantId, id);
  }
  @Post('appointments/:id/calendar') calendar(
    @Req() r: AuthedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
  ) {
    parse(z.object({ confirm: z.literal(true) }), body);
    return this.commerce.syncCalendar(r.user.tenantId, id);
  }
  @Get('social/comments') socialComments(@Req() r: AuthedRequest, @Query() query: unknown) {
    const filters = parse(z.object({
      page: z.coerce.number().int().min(1).max(100000).default(1),
      channelType: z.enum(['facebook', 'instagram']).optional(),
      automatedOnly: z.literal('true').optional(),
    }), query);
    return this.marketingComments.comments(r.user.tenantId, filters);
  }

  @Post('social/comments/:id/reply') replyToSocialComment(
    @Req() r: AuthedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
  ) {
    const input = parse(z.object({
      confirm: z.literal(true),
      text: z.string().trim().min(1).max(1000),
    }), body);
    return this.marketingComments.replyToComment(r.user.tenantId, r.user.userId, id, input.text);
  }

  @Post('social/comments/:id/private-reply') replyPrivatelyToSocialComment(
    @Req() r: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown,
  ) {
    const input = parse(z.object({
      confirm: z.literal(true), text: z.string().trim().min(1).max(1000),
    }), body);
    return this.marketingComments.replyPrivately(r.user.tenantId,r.user.userId,id,input.text);
  }

  @Get('social/channels/:id/provider-posts') providerPosts(
    @Req() r: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Query('after') cursor: unknown,
  ) {
    const after = parse(z.string().max(2048).optional(), cursor);
    return this.marketingComments.providerPosts(r.user.tenantId, id, after);
  }

  @Get('social/comment-rules') socialCommentRules(@Req() r: AuthedRequest) {
    return this.marketingComments.rules(r.user.tenantId);
  }

  @Post('social/comment-rules') createSocialCommentRule(@Req() r: AuthedRequest,@Body() body: unknown) {
    return this.marketingComments.saveRule(r.user.tenantId,r.user.userId,parse(commentRuleSchema,body));
  }

  @Patch('social/comment-rules/:id') editSocialCommentRule(
    @Req() r: AuthedRequest,@Param('id',ParseUUIDPipe) id: string,@Body() body: unknown,
  ) {
    return this.marketingComments.saveRule(r.user.tenantId,r.user.userId,parse(commentRuleSchema,body),id);
  }

  @Get('social/usage') socialUsage(@Req() r: AuthedRequest) {
    return this.social.usage(r.user.tenantId);
  }

  @Get('social/analytics') socialAnalytics(@Req() r: AuthedRequest,@Query() query: unknown) {
    const range = parse(z.object({
      from: z.iso.date(),
      until: z.iso.date(),
      channel: z.enum(['facebook','instagram']).optional(),
    }),query);
    const duration = Date.parse(range.until)-Date.parse(range.from);
    if (duration<0 || duration>365*86400_000)
      throw new BadRequestException('Choose an ordered reporting range of up to 366 days');
    return this.social.analytics(r.user.tenantId,range);
  }

  @Get('social') posts(@Req() r: AuthedRequest) {
    return this.social.list(r.user.tenantId);
  }
  @Get('social/index') socialIndex(@Req() r: AuthedRequest,@Query() query:unknown){
    const q=parse(z.object({from:z.string().datetime().optional(),until:z.string().datetime().optional(),channelType:z.enum(['facebook','instagram']).optional(),format:z.enum(['multimedia','cta','carousel']).optional(),kind:z.enum(['text','link','image','video','carousel','cta']).optional(),channelId:z.string().uuid().optional(),status:z.enum(['draft','scheduled','sending','published','failed','ambiguous']).optional(),q:z.string().trim().max(150).default(''),page:z.coerce.number().int().min(1).max(100000).default(1),limit:z.coerce.number().int().min(1).max(100).default(10)}),query);
    if ((q.from || q.until) && (!q.from || !q.until ||
      Date.parse(q.until) <= Date.parse(q.from) ||
      Date.parse(q.until) - Date.parse(q.from) > 43 * 86400_000)) {
      throw new BadRequestException('Choose a calendar range of up to 43 days');
    }
    return this.social.index(r.user.tenantId,q);
  }
  @Get('social/:id/detail') socialDetail(@Req() r:AuthedRequest,@Param('id',ParseUUIDPipe) id:string){return this.social.detail(r.user.tenantId,id);}
  @Post('social/:id/cancel') cancelSocial(@Req() r:AuthedRequest,@Param('id',ParseUUIDPipe) id:string,@Body() body:unknown){
    parse(z.object({confirm:z.literal(true)}),body);
    return this.social.cancel(r.user.tenantId,id);
  }
  @Post('social') savePost(@Req() r: AuthedRequest, @Body() body: unknown) {
    return this.social.save(r.user.tenantId, parse(socialSchema, body));
  }
  @Post('social/batch') savePosts(@Req() r: AuthedRequest, @Body() body: unknown) {
    const { posts } = parse(z.object({ posts: z.array(socialSchema).min(1).max(10) }), body);
    return this.social.saveBatch(r.user.tenantId, posts);
  }
  @Post('social/:id/publish') publishPost(
    @Req() r: AuthedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
  ) {
    parse(z.object({ confirm: z.literal(true) }), body);
    return this.social.queue(r.user.tenantId, id, new Date().toISOString(), true);
  }
  @Patch('social/:id') editPost(
    @Req() r: AuthedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
  ) {
    return this.social.save(r.user.tenantId, parse(socialSchema, body), id);
  }
  @Post('social/:id/preview') preview(
    @Req() r: AuthedRequest,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.social.preview(r.user.tenantId, id);
  }
  @Post('social/:id/queue') queue(
    @Req() r: AuthedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
  ) {
    const b = parse(
      z.object({ confirm: z.literal(true), scheduledAt: z.string().datetime().refine(value=>Date.parse(value)>Date.now(),'Choose a future publishing time') }),
      body,
    );
    return this.social.queue(r.user.tenantId, id, b.scheduledAt);
  }
  @Post('social/:id/copy') copySocialPost(
    @Req() r: AuthedRequest,@Param('id',ParseUUIDPipe) id: string,
  ) {
    return this.social.copy(r.user.tenantId,id);
  }
  @Post('social/:id/retry-draft') retry(
    @Req() r: AuthedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
  ) {
    const b = parse(z.object({ reconciled: z.boolean() }), body);
    if (!b.reconciled) throw new BadRequestException('Reconcile previous outcome first');
    return this.social.retry(r.user.tenantId, id);
  }
}
