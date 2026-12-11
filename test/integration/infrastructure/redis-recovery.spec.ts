import { BullModule, getQueueToken } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import type { TestingModule } from '@nestjs/testing';
import { Worker } from 'bullmq';
import type { Queue } from 'bullmq';
import { Types } from 'mongoose';
import { randomUUID } from 'node:crypto';
import type { EventEmitter } from 'node:events';
import { createServer } from 'node:net';
import type { Socket } from 'node:net';
import { loadLocalEnvironment } from '../../../scripts/local-environment';
import type { LocalEnvironment } from '../../../scripts/local-environment';
import { AppConfigService } from 'src/config/config.service';
import { QueueModule } from 'src/infrastructure/queue/queue.module';
import { RedisModule } from 'src/infrastructure/redis/redis.module';
import { RedisService } from 'src/infrastructure/redis/redis.service';
import { AuthNotificationProducer } from 'src/modules/auth/notifications/auth-notification.producer';
import { AUTH_NOTIFICATION_QUEUE } from 'src/modules/auth/notifications/auth-notification-job.types';
import type { AuthNotificationJobData } from 'src/modules/auth/notifications/auth-notification-job.types';
import { RedisFaultProxy } from './redis-fault-proxy';

@Module({})
class RecoveryConfigurationModule {}

async function deadline<T>(operation: Promise<T>, timeoutMs = 10_000): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      operation,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('Test operation deadline exceeded')), timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function waitFor(condition: () => boolean): Promise<void> {
  const startedAt = performance.now();
  while (!condition()) {
    if (performance.now() - startedAt >= 10_000) throw new Error('Test state deadline exceeded');
    await new Promise<void>((resolve) => setTimeout(resolve, 25));
  }
}

function refusedConnections(client: EventEmitter): () => number {
  let refused = 0;
  client.on('error', (error: unknown) => {
    if (
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      error.code === 'ECONNREFUSED'
    ) {
      refused += 1;
    }
  });
  return () => refused;
}

function configuration(port: number, connectTimeoutMs = 500): AppConfigService {
  return new AppConfigService(
    new ConfigService({
      app: { nodeEnv: 'test', shutdownTimeoutMs: 1000 },
      database: {
        redisHost: '127.0.0.1',
        redisPort: port,
        redisDb: 0,
        connectTimeoutMs,
        redisCommandTimeoutMs: 300,
      },
    }),
  );
}

describe('Redis and BullMQ recovery on dedicated test dependencies', () => {
  let environment: LocalEnvironment;

  beforeAll(async () => {
    if (process.env.OMNIDINE_PROFILE !== 'test' || !process.env.OMNIDINE_ENV_FILE) {
      throw new Error('Use the explicit test environment runner for recovery integration.');
    }
    environment = await loadLocalEnvironment({
      profile: 'test',
      envFile: process.env.OMNIDINE_ENV_FILE,
    });
  });

  it('automatically restores Redis, producer and worker after more than three refused reconnects', async () => {
    const proxy = new RedisFaultProxy(environment.redis.host, environment.redis.port);
    let application: TestingModule | undefined;
    let redis: RedisService | undefined;
    let queue: Queue<AuthNotificationJobData> | undefined;
    let worker: Worker<AuthNotificationJobData> | undefined;
    await proxy.start();
    try {
      application = await Test.createTestingModule({
        imports: [
          {
            global: true,
            module: RecoveryConfigurationModule,
            providers: [{ provide: AppConfigService, useValue: configuration(proxy.port) }],
            exports: [AppConfigService],
          },
          RedisModule,
          QueueModule,
          BullModule.registerQueue({
            name: AUTH_NOTIFICATION_QUEUE,
            prefix: `omnidine:test:recovery:${randomUUID()}`,
          }),
        ],
        providers: [AuthNotificationProducer],
      }).compile();
      queue = application.get<Queue<AuthNotificationJobData>>(
        getQueueToken(AUTH_NOTIFICATION_QUEUE),
      );
      queue.on('error', () => undefined);
      await application.init();
      const service = application.get<RedisService>(RedisService);
      redis = service;
      const redisClient = service.client;
      const queueClient = await queue.client;
      let handledJobs = 0;
      worker = new Worker<AuthNotificationJobData>(
        AUTH_NOTIFICATION_QUEUE,
        () => {
          handledJobs += 1;
          return Promise.resolve();
        },
        { connection: queue.opts.connection, prefix: queue.opts.prefix },
      );
      worker.on('error', () => undefined);
      await deadline(worker.waitUntilReady());
      const workerClient = await worker.client;
      const failures = [redisClient, queueClient, workerClient].map(refusedConnections);
      const producer = application.get(AuthNotificationProducer);
      const job: AuthNotificationJobData = {
        email: 'recovery@example.test',
        otp: 'test-only',
        purpose: 'email_verification',
        challengeId: randomUUID(),
        expiresAt: Date.now() + 60_000,
        userId: new Types.ObjectId().toHexString(),
      };
      await producer.enqueue(job);
      await waitFor(() => handledJobs === 1);

      await proxy.stop();
      await waitFor(() =>
        [redisClient, queueClient, workerClient].every((c) => c.status !== 'ready'),
      );
      const startedAt = performance.now();
      await expect(producer.enqueue(job)).rejects.toMatchObject({
        errorCode: 'INTERNAL_001',
        details: { reason: 'DEPENDENCY_UNAVAILABLE' },
      });
      await expect(redisClient.ping()).rejects.toThrow();
      expect(performance.now() - startedAt).toBeLessThan(1500);
      await waitFor(() => failures.every((count) => count() >= 4));
      expect([redisClient, queueClient, workerClient].every((c) => c.status !== 'end')).toBe(true);

      await proxy.start();
      // No client.connect() here: this is transport recovery, not an explicit application restart.
      await waitFor(() =>
        [redisClient, queueClient, workerClient].every((c) => c.status === 'ready'),
      );
      await expect(
        Promise.all([redisClient, queueClient, workerClient].map((c) => c.ping())),
      ).resolves.toEqual(['PONG', 'PONG', 'PONG']);
      expect(handledJobs).toBe(1);
      await producer.enqueue(job);
      await waitFor(() => handledJobs === 2);
    } finally {
      try {
        await proxy.start();
        if (worker) await deadline(worker.close(true), 2000);
        if (queue) await deadline(queue.obliterate({ force: true }), 2000);
        if (application) await deadline(application.close(), 2000);
      } finally {
        if (worker) await worker.disconnect();
        if (queue) await queue.disconnect();
        redis?.client.disconnect();
        await proxy.stop();
      }
    }
  }, 30_000);

  it('bounds initialization when TCP accepts connections but Redis never becomes ready', async () => {
    const sockets = new Set<Socket>();
    const blackhole = createServer((socket) => {
      sockets.add(socket);
      socket.on('error', () => undefined);
      socket.once('close', () => sockets.delete(socket));
    });
    await new Promise<void>((resolve) => blackhole.listen(0, '127.0.0.1', resolve));
    const address = blackhole.address();
    if (!address || typeof address === 'string') throw new Error('Missing test TCP port');
    const service = new RedisService(configuration(address.port, 200));
    const startedAt = performance.now();
    try {
      await expect(deadline(service.onModuleInit(), 1500)).rejects.toThrow(
        'Redis initialization failed',
      );
      await waitFor(() => service.client.stream.destroyed);
      expect(performance.now() - startedAt).toBeLessThan(1500);
      await deadline(service.onApplicationShutdown(), 1500);
    } finally {
      service.client.disconnect();
      for (const socket of sockets) socket.destroy();
      await new Promise<void>((resolve, reject) =>
        blackhole.close((error) => (error ? reject(error) : resolve())),
      );
    }
  });
});
