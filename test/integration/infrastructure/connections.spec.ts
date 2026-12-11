import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { getConnectionToken } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import type { TestingModule } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import type { Connection } from 'mongoose';
import { loadLocalEnvironment } from '../../../scripts/local-environment';
import { AppConfigService } from 'src/config/config.service';
import { MongoModule } from 'src/infrastructure/mongo/mongo.module';
import { MongoTransactionService } from 'src/infrastructure/mongo/mongo-transaction.service';
import { RedisModule } from 'src/infrastructure/redis/redis.module';
import { RedisService } from 'src/infrastructure/redis/redis.service';

@Module({})
class TestConfigurationModule {}

describe('infrastructure connections on dedicated test dependencies', () => {
  let application: TestingModule | undefined;
  let connection: Connection;
  let redis: RedisService;

  beforeAll(async () => {
    if (process.env.OMNIDINE_PROFILE !== 'test' || !process.env.OMNIDINE_ENV_FILE) {
      throw new Error('Use the explicit test environment runner for infrastructure integration.');
    }
    const environment = await loadLocalEnvironment({
      profile: 'test',
      envFile: process.env.OMNIDINE_ENV_FILE,
    });
    const config = new AppConfigService(
      new ConfigService({
        app: { shutdownTimeoutMs: 1000 },
        database: {
          mongodbUri: environment.mongoUri,
          redisHost: environment.redis.host,
          redisPort: environment.redis.port,
          redisDb: 0,
          serverSelectionTimeoutMs: 5000,
          connectTimeoutMs: 5000,
          socketTimeoutMs: 10_000,
          redisCommandTimeoutMs: 1000,
          transactionTimeoutMs: 5000,
          maxCommitTimeMs: 1000,
        },
      }),
    );
    application = await Test.createTestingModule({
      imports: [
        {
          global: true,
          module: TestConfigurationModule,
          providers: [{ provide: AppConfigService, useValue: config }],
          exports: [AppConfigService],
        },
        MongoModule,
        RedisModule,
      ],
    }).compile();
    await application.init();
    connection = application.get<Connection>(getConnectionToken());
    redis = application.get(RedisService);
  }, 20_000);

  afterAll(async () => {
    if (application) {
      await application.close();
      expect(connection.readyState).toBe(0);
      expect(redis.client.status).toBe('end');
    }
  });

  it('resolves the default Mongoose connection and concrete Redis provider through DI', async () => {
    expect(connection.readyState).toBe(1);
    expect(await redis.client.ping()).toBe('PONG');
  });

  it('commits and rolls back through the shared transaction runner using a real session', async () => {
    const database = connection.db;
    if (!database || !application) throw new Error('Test Mongo connection is unavailable.');
    const collection = await database.createCollection<{ marker: string }>(
      `_b2_${randomUUID().replaceAll('-', '')}`,
    );
    const transactions = application.get(MongoTransactionService);
    try {
      expect(
        await transactions.run(async (session) => {
          await collection.insertOne({ marker: 'committed' }, { session });
          return 'committed';
        }),
      ).toBe('committed');
      await expect(
        transactions.run(async (session) => {
          await collection.insertOne({ marker: 'rolled-back' }, { session });
          throw new Error('intentional rollback');
        }),
      ).rejects.toThrow('intentional rollback');
      expect(await collection.find({}, { projection: { _id: 0 } }).toArray()).toEqual([
        { marker: 'committed' },
      ]);
    } finally {
      await collection.drop();
    }
  }, 15_000);
});
