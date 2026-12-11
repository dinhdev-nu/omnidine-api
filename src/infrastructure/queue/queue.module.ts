import { BullModule } from '@nestjs/bullmq';
import { Global, Module } from '@nestjs/common';
import { AppConfigService } from 'src/config/config.service';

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
          maxRetriesPerRequest: null,
          enableOfflineQueue: false,
          retryStrategy: (attempt: number) => (attempt <= 3 ? attempt * 200 : null),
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
