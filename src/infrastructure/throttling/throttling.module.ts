import { Module } from '@nestjs/common';
import { RedisModule } from 'src/infrastructure/redis/redis.module';
import { ActorMutationThrottleGuard } from './actor-mutation-throttle.guard';
import { IpThrottleGuard } from './ip-throttle.guard';
import { ThrottleCounterStore } from './throttle-counter.store';

@Module({
  imports: [RedisModule],
  providers: [ThrottleCounterStore, IpThrottleGuard, ActorMutationThrottleGuard],
  exports: [ThrottleCounterStore, IpThrottleGuard, ActorMutationThrottleGuard],
})
export class ThrottlingModule {}
