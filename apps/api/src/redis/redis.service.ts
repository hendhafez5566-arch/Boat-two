import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { createClient } from 'redis';
import { env } from '../config/env';

const LEASE_MS = 60_000;

@Injectable()
export class RedisService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger(RedisService.name);
  private readonly client = env.REDIS_URL ? createClient({ url: env.REDIS_URL, disableOfflineQueue: true }) : null;
  private readonly subscriber = this.client?.duplicate();

  get status() {
    if (!this.client) return 'unconfigured';
    return this.client.isReady && this.subscriber?.isReady ? 'up' : 'down';
  }

  get configured() { return Boolean(this.client); }

  async onModuleInit() {
    if (!this.client || !this.subscriber) return;
    for (const connection of [this.client, this.subscriber]) {
      connection.on('error', (error: Error) => this.log.warn(error.message));
    }
    await Promise.all([this.client.connect(), this.subscriber.connect()]);
  }

  async onModuleDestroy() {
    await Promise.all([
      this.client?.isOpen ? this.client.disconnect() : undefined,
      this.subscriber?.isOpen ? this.subscriber.disconnect() : undefined,
    ]);
  }

  async subscribe(channel: string, handle: (message: string) => void) {
    await this.subscriber?.subscribe(channel, handle);
  }

  async publish(channel: string, message: string) {
    await this.client?.publish(channel, message);
  }

  async serial(key: string, task: () => Promise<void>) {
    const client = this.client;
    if (!client) throw new Error('Redis is not configured');
    const lock = 'boat:conversation:' + key;
    const token = randomUUID();
    const deadline = Date.now() + LEASE_MS;
    while (await client.set(lock, token, { NX: true, PX: LEASE_MS }) !== 'OK') {
      if (Date.now() >= deadline) throw new Error('Conversation lock acquisition timed out');
      await delay(150);
    }
    const compareAndExpire = "if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('PEXPIRE', KEYS[1], ARGV[2]) end return 0";
    const compareAndDelete = "if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) end return 0";
    const heartbeat = setInterval(() => {
      void client.eval(compareAndExpire, { keys: [lock], arguments: [token, String(LEASE_MS)] })
        .catch(() => this.log.warn('Could not renew conversation lock'));
    }, LEASE_MS / 4);
    heartbeat.unref();
    try {
      await task();
    } finally {
      clearInterval(heartbeat);
      await client.eval(compareAndDelete, { keys: [lock], arguments: [token] })
        .catch(() => this.log.warn('Could not release conversation lock'));
    }
  }
}
