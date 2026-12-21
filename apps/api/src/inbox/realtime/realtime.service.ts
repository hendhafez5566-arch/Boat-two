import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { RedisService } from '../../redis/redis.service';
import { ReplaySubject } from 'rxjs';
import { TenantBus } from './tenant-bus';

export type RealtimeEvent =
  | { type: 'message'; conversationId: string; message: Record<string, unknown> }
  | { type: 'message_status'; conversationId: string; messageId: string; status: string; error?: string; deliveryUncertain?: boolean; dispatchExhausted?: boolean }
  | { type: 'conversation'; conversationId: string; reason: string };

@Injectable()
export class RealtimeService implements OnApplicationBootstrap {
  private readonly stopping = new ReplaySubject<void>(1);
  readonly stopping$ = this.stopping.asObservable();
  readonly bus = new TenantBus<RealtimeEvent>();

  private readonly log = new Logger(RealtimeService.name);
  private readonly topic = 'boat:inbox';

  constructor(private readonly redis: RedisService) {}

  stopStreams() {
    this.stopping.next();
    this.stopping.complete();
  }

  async onApplicationBootstrap() {
    await this.redis.subscribe(this.topic, (message) => {
      try {
        const envelope = JSON.parse(message) as { tenantId: string; event: RealtimeEvent };
        if (typeof envelope.tenantId === 'string' && envelope.event) this.bus.publish(envelope.tenantId, envelope.event);
      } catch {
        this.log.warn('Invalid inbox event');
      }
    });
  }

  private publish(tenantId: string, event: RealtimeEvent) {
    if (!this.redis.configured) {
      this.bus.publish(tenantId, event);
      return;
    }
    void this.redis.publish(this.topic, JSON.stringify({ tenantId, event })).catch(() => this.log.warn('Inbox publish failed'));
  }

  @OnEvent('message.created')
  onMessage(e: { tenantId: string; conversationId: string; message: Record<string, unknown> }) {
    this.publish(e.tenantId, { type: 'message', conversationId: e.conversationId, message: e.message });
  }

  @OnEvent('message.status')
  onStatus(e: { tenantId: string; conversationId: string; messageId: string; status: string; error?: string; deliveryUncertain?: boolean; dispatchExhausted?: boolean }) {
    this.publish(e.tenantId, { type: 'message_status', conversationId: e.conversationId, messageId: e.messageId, status: e.status, error: e.error, deliveryUncertain: e.deliveryUncertain, dispatchExhausted: e.dispatchExhausted });
  }

  @OnEvent('conversation.updated')
  onConversation(e: { tenantId: string; conversationId: string; reason: string }) {
    this.publish(e.tenantId, { type: 'conversation', conversationId: e.conversationId, reason: e.reason });
  }

  @OnEvent('conversation.handoff')
  onHandoff(e: { tenantId: string; conversationId: string }) {
    this.publish(e.tenantId, { type: 'conversation', conversationId: e.conversationId, reason: 'handoff' });
  }
}
