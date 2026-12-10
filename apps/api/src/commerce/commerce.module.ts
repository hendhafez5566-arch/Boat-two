import { MarketingMetaAdsController } from "./marketing-meta-ads.controller";
import { CryptoService } from "../messaging/crypto.service";
import { MarketingLeadScoringController } from './marketing-lead-scoring.controller';
import { MarketingAdsController } from './marketing-ads.controller';
import { MetaCatalogController } from './meta-catalog.controller';
import { OrderWorkflowsModule } from './order-workflows.module';
import { DataSourcesService } from './data-sources.service';
import { DataSourcesController } from './data-sources.controller';
import { Module } from '@nestjs/common';
import { MessagingModule } from '../messaging/messaging.module';
import { IntegrationsModule } from '../integrations/integrations.module';
import { CommerceService } from './commerce.service';
import { SocialService } from './social.service';
import { CommerceController } from './commerce.controller';
@Module({
  imports: [MessagingModule, IntegrationsModule, OrderWorkflowsModule],
  providers: [CryptoService, CommerceService, SocialService, DataSourcesService],
  controllers: [MarketingMetaAdsController, MarketingLeadScoringController, MarketingAdsController, MetaCatalogController, CommerceController, DataSourcesController],
  exports: [CommerceService, DataSourcesService],
})
export class CommerceModule {}
