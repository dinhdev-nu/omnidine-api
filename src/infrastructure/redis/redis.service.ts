import { Injectable } from '@nestjs/common';
import type { OnApplicationShutdown, OnModuleInit } from '@nestjs/common';
import Redis from 'ioredis';
import { AppConfigService } from 'src/config/config.service';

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
      commandTimeout: database.redisCommandTimeoutMs,
      maxRetriesPerRequest: 1,
      retryStrategy: (attempt) => (attempt <= 3 ? attempt * 200 : null),
    });
    // Connection and command promises report failures; never dump provider errors to stderr.
    this.client.on('error', () => undefined);
  }

  async onModuleInit(): Promise<void> {
    try {
      await this.client.connect();
      await this.client.ping();
    } catch {
      this.client.disconnect();
      throw new Error('Redis initialization failed');
    }
  }

  async onApplicationShutdown(): Promise<void> {
    if (this.client.status === 'end') return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        this.client.quit(),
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
      this.client.disconnect();
    }
  }
}
