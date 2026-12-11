import { BullModule } from '@nestjs/bullmq';
import { Global, Module } from '@nestjs/common';
import { AppConfigService } from 'src/config/config.service';
import { redisRetryDelay } from '../redis/redis-retry-delay';

@Global()
@Module({
  imports: [
    BullModule.forRootAsync({
      inject: [AppConfigService],
      useFactory: (config: AppConfigService) => ({
        prefix: `omnidine:${config.app.nodeEnv}:queue`,
        connection: {
          host: config.database.redisHost,
          port: config.database.redisPort,
          password: config.database.redisPassword || undefined,
          db: config.database.redisDb,
          connectTimeout: config.database.connectTimeoutMs,
          disconnectTimeout: 0,
          maxRetriesPerRequest: null,
          enableOfflineQueue: false,
          // Workers reconnect indefinitely; producers enforce their own command deadline.
          retryStrategy: redisRetryDelay,
        },
        defaultJobOptions: {
          attempts: 2,
          backoff: { type: 'exponential', delay: 1000 },
          removeOnComplete: true,
          removeOnFail: true,
        },
      }),
    }),
  ],
  exports: [BullModule],
})
export class QueueModule {}
