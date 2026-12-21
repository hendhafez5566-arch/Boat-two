import { Module } from '@nestjs/common';
import { MetaAdapter } from './adapters/meta.adapter';
import { WhatsAppAdapter } from './adapters/whatsapp.adapter';
import { ChannelsController } from './channels.controller';
import { ChannelsService } from './channels.service';
import { CryptoService } from './crypto.service';
import { MessagingService } from './messaging.service';
import { MessagingWorker } from './messaging.worker';
import { WebhooksController } from './webhooks.controller';
import { WhatsAppTemplatesController } from './whatsapp-templates.controller';
import { WhatsAppTemplatesService } from './whatsapp-templates.service';
import { WidgetAssetController, WidgetController } from './widget.controller';

@Module({
  controllers: [WhatsAppTemplatesController, ChannelsController, WebhooksController, WidgetController, WidgetAssetController],
  providers: [WhatsAppTemplatesService, CryptoService, ChannelsService, MessagingService, MessagingWorker, WhatsAppAdapter, MetaAdapter],
  exports: [MessagingService, ChannelsService],
})
export class MessagingModule {}
