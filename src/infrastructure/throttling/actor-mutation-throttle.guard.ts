import { Injectable } from '@nestjs/common';
import type { CanActivate, ExecutionContext } from '@nestjs/common';
import type { Request, Response } from 'express';
import { createHash } from 'node:crypto';
import { AppConfigService } from 'src/config/config.service';
import { ERROR_CODES } from 'src/infrastructure/http/constants/error-codes';
import { ApiException } from 'src/infrastructure/http/exceptions/api.exception';
import { ThrottleCounterStore } from './throttle-counter.store';
import type { ThrottleCounterRecord } from './throttle-counter.store';

interface MutationRequest extends Request {
  actor?: { userId: string };
  restaurant?: { restaurantId: string };
}

@Injectable()
export class ActorMutationThrottleGuard implements CanActivate {
  constructor(
    private readonly config: AppConfigService,
    private readonly counters: ThrottleCounterStore,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (context.getType() !== 'http') return true;
    const request = context.switchToHttp().getRequest<MutationRequest>();
    if (['GET', 'HEAD', 'OPTIONS'].includes(request.method) || !request.actor) return true;
    // Auth and tenant guards supply this context; headers and body cannot select a quota identity.
    const key = createHash('sha256')
      .update(
        JSON.stringify([
          context.getClass().name,
          context.getHandler().name,
          request.actor.userId,
          request.restaurant?.restaurantId ?? null,
        ]),
      )
      .digest('hex');
    const quota = this.config.throttler;
    let counter: ThrottleCounterRecord;
    try {
      counter = await this.counters.increment(
        key,
        quota.private_mutation_ttl,
        quota.private_mutation_limit,
        0,
        'private-mutation',
      );
    } catch {
      throw new ApiException(503, ERROR_CODES.INTERNAL, 'A required dependency is unavailable.', {
        reason: 'DEPENDENCY_UNAVAILABLE',
      });
    }
    if (counter.isBlocked) {
      const retryAfterSeconds = Math.max(1, counter.timeToBlockExpire || counter.timeToExpire);
      context.switchToHttp().getResponse<Response>().setHeader('Retry-After', retryAfterSeconds);
      throw new ApiException(
        429,
        ERROR_CODES.RATE_LIMITED,
        'Too many requests.',
        {
          reason: 'RATE_LIMITED',
        },
        retryAfterSeconds,
      );
    }
    return true;
  }
}
