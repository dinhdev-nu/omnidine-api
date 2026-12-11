import { Injectable } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import { ConnectionStates } from 'mongoose';
import type { Connection } from 'mongoose';
import { RedisService } from 'src/infrastructure/redis/redis.service';

export interface Probe {
  readonly status: 'ok' | 'unavailable';
  readonly timestamp: string;
}

@Injectable()
export class HealthService {
  constructor(
    @InjectConnection() private readonly connection: Connection,
    private readonly redis: RedisService,
  ) {}

  liveness(): Probe {
    return { status: 'ok', timestamp: new Date().toISOString() };
  }

  async readiness(): Promise<Probe> {
    let deadline: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        Promise.all([this.checkMongo(), this.checkRedis()]),
        new Promise<never>((_resolve, reject) => {
          deadline = setTimeout(() => reject(new Error('Readiness deadline exceeded')), 1_000);
        }),
      ]);
      return this.liveness();
    } catch {
      return { status: 'unavailable', timestamp: new Date().toISOString() };
    } finally {
      if (deadline) clearTimeout(deadline);
    }
  }

  private async checkMongo(): Promise<void> {
    const database = this.connection.db;
    if (this.connection.readyState !== ConnectionStates.connected || !database) {
      throw new Error('Mongo is not connected');
    }
    const hello: unknown = await database.admin().command({ hello: 1 }, { timeoutMS: 900 });
    if (
      typeof hello !== 'object' ||
      hello === null ||
      !('setName' in hello) ||
      typeof hello.setName !== 'string' ||
      !('isWritablePrimary' in hello) ||
      hello.isWritablePrimary !== true
    ) {
      throw new Error('Mongo replica set is not writable');
    }
  }

  private async checkRedis(): Promise<void> {
    if ((await this.redis.client.ping()) !== 'PONG') {
      throw new Error('Redis is not ready');
    }
  }
}
