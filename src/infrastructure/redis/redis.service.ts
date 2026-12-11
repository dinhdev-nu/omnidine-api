import { Injectable } from '@nestjs/common';
import type { OnApplicationShutdown, OnModuleInit } from '@nestjs/common';
import Redis from 'ioredis';
import { AppConfigService } from 'src/config/config.service';
import { redisRetryDelay } from './redis-retry-delay';

@Injectable()
export class RedisService implements OnModuleInit, OnApplicationShutdown {
  readonly client: Redis;

  constructor(private readonly config: AppConfigService) {
    const database = config.database;
    this.client = new Redis({
      host: database.redisHost,
      port: database.redisPort,
      password: database.redisPassword || undefined,
      db: database.redisDb,
      lazyConnect: true,
      enableOfflineQueue: false,
      connectTimeout: database.connectTimeoutMs,
      // Forced lifecycle disconnect must not wait for a half-open peer to close.
      disconnectTimeout: 0,
      commandTimeout: database.redisCommandTimeoutMs,
      maxRetriesPerRequest: 1,
      retryStrategy: redisRetryDelay,
    });
    // Connection and command promises report failures; never dump provider errors to stderr.
    this.client.on('error', () => undefined);
  }

  async onModuleInit(): Promise<void> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        (async () => {
          await this.client.connect();
          await this.client.ping();
        })(),
        new Promise<never>((_, reject) => {
          timer = setTimeout(
            () => reject(new Error('Redis initialization deadline exceeded')),
            this.config.database.connectTimeoutMs + this.config.database.redisCommandTimeoutMs,
          );
        }),
      ]);
    } catch {
      this.client.disconnect();
      throw new Error('Redis initialization failed');
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  async onApplicationShutdown(): Promise<void> {
    if (this.client.status === 'end') return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let onEnd: (() => void) | undefined;
    const ended = new Promise<void>((resolve) => {
      onEnd = resolve;
      this.client.once('end', resolve);
    });
    try {
      await Promise.race([
        this.client
          .quit()
          .catch(() => this.client.disconnect())
          .then(() => ended),
        new Promise<never>((_, reject) => {
          timer = setTimeout(
            () => reject(new Error('Redis shutdown deadline exceeded')),
            this.config.app.shutdownTimeoutMs,
          );
        }),
      ]);
    } catch {
      this.client.disconnect();
    } finally {
      if (timer) clearTimeout(timer);
      if (onEnd) this.client.off('end', onEnd);
      this.client.disconnect();
    }
  }
}
