import { MarketingCommentsService } from './marketing-comments.service';
import { HeldInboundController } from './held-inbound.controller';
import { WhatsAppFlowsController } from './whatsapp-flows.controller';
import { WhatsAppFlowsService } from './whatsapp-flows.service';
import { WhatsAppFlowsGateway } from './whatsapp-flows.gateway';
import { DeliveryBudget } from './delivery-budget';
import { OutboundService } from './outbound.service';
import { WhatsAppTemplateSyncWorker } from './whatsapp-template-sync.worker';
import { TemplatesController } from './templates.controller';
import { MetaConnectController } from './meta-connect.controller';
import { Module } from '@nestjs/common';
import { MetaAdapter } from './adapters/meta.adapter';
import { WhatsAppAdapter } from './adapters/whatsapp.adapter';
import { TelegramAdapter } from './adapters/telegram.adapter';
import { ChannelsController } from './channels.controller';
import { ChannelsService } from './channels.service';
import { CryptoService } from './crypto.service';
import { MessagingService } from './messaging.service';
import { WebhooksController } from './webhooks.controller';
import { WidgetAssetController, WidgetController } from './widget.controller';

@Module({
  controllers: [
    HeldInboundController,
    WhatsAppFlowsController,
    MetaConnectController,
    TemplatesController,
    ChannelsController,
    WebhooksController,
    WidgetController,
    WidgetAssetController,
  ],
  providers: [
    MarketingCommentsService,
    WhatsAppTemplateSyncWorker,
    WhatsAppFlowsService,
    WhatsAppFlowsGateway,
    DeliveryBudget,
    OutboundService,
    CryptoService,
    ChannelsService,
    MessagingService,
    WhatsAppAdapter,
    TelegramAdapter,
    MetaAdapter,
  ],
  exports: [MarketingCommentsService, DeliveryBudget, MessagingService, ChannelsService, OutboundService],
})
export class MessagingModule {}
