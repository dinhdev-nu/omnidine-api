import { Module } from '@nestjs/common';
import { MongoModule } from 'src/infrastructure/mongo/mongo.module';
import { RedisModule } from 'src/infrastructure/redis/redis.module';
import { HealthController } from './health.controller';
import { HealthService } from './health.service';

@Module({
  imports: [MongoModule, RedisModule],
  controllers: [HealthController],
  providers: [HealthService],
})
export class HealthModule {}
