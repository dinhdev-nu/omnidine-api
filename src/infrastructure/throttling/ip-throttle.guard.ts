import { Injectable } from '@nestjs/common';
import type { CanActivate, ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { THROTTLER_SKIP } from '@nestjs/throttler/dist/throttler.constants';
import type { Request, Response } from 'express';
import { createHash } from 'node:crypto';
import { AppConfigService } from 'src/config/config.service';
import { ERROR_CODES } from 'src/infrastructure/http/constants/error-codes';
import { SKIP_THROTTLE_KEY } from 'src/infrastructure/http/decorators/skip-throttle.decorator';
import { ApiException } from 'src/infrastructure/http/exceptions/api.exception';
import { ThrottleCounterStore } from './throttle-counter.store';
import type { ThrottleCounterRecord } from './throttle-counter.store';

interface Quota {
  readonly name: string;
  readonly limit: number;
  readonly ttl: number;
  readonly blockDuration: number;
}

const CUSTOM_NAME = 'APP:THROTTLER:CUSTOM:NAME';
const CUSTOM_LIMIT = 'APP:THROTTLER:CUSTOM:LIMIT';
const CUSTOM_TTL = 'APP:THROTTLER:CUSTOM:TTL';
const CUSTOM_BLOCK = 'APP:THROTTLER:CUSTOM:BLOCK_DURATION';

@Injectable()
export class IpThrottleGuard implements CanActivate {
  constructor(
    private readonly config: AppConfigService,
    private readonly counters: ThrottleCounterStore,
    private readonly reflector: Reflector,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (context.getType() !== 'http') return true;
    const targets = [context.getHandler(), context.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(SKIP_THROTTLE_KEY, targets)) return true;
    const throttling = this.config.throttler;
    if (!this.reflector.getAllAndOverride<boolean>(`${THROTTLER_SKIP}global`, targets)) {
      await this.enforce(context, {
        name: 'global',
        limit: throttling.limit,
        ttl: throttling.ttl,
        blockDuration: throttling.block_duration,
      });
    }
    const customName = this.reflector.getAllAndOverride<string>(CUSTOM_NAME, targets);
    if (customName) {
      const limit = this.reflector.getAllAndOverride<number>(CUSTOM_LIMIT, targets);
      const ttl = this.reflector.getAllAndOverride<number>(CUSTOM_TTL, targets);
      if (typeof limit !== 'number' || typeof ttl !== 'number') {
        throw new ApiException(500, ERROR_CODES.INTERNAL, 'Invalid throttle configuration');
      }
      await this.enforce(context, {
        name: customName,
        limit,
        ttl,
        blockDuration: this.reflector.getAllAndOverride<number>(CUSTOM_BLOCK, targets) ?? 0,
      });
    } else if (!this.reflector.getAllAndOverride<boolean>(`${THROTTLER_SKIP}default`, targets)) {
      await this.enforce(context, {
        name: 'default',
        limit: throttling.default_limit,
        ttl: throttling.default_ttl,
        blockDuration: throttling.default_block_duration,
      });
    }
    return true;
  }

  private async enforce(context: ExecutionContext, quota: Quota): Promise<void> {
    const request = context.switchToHttp().getRequest<Request>();
    const response = context.switchToHttp().getResponse<Response>();
    // Express applies the configured trusted-proxy policy before exposing req.ip.
    const ip = (request.ip ?? request.socket?.remoteAddress ?? 'unknown')
      .replace(/^::ffff:/u, '')
      .toLowerCase();
    const scope =
      quota.name === 'global' || quota.name.startsWith('auth-')
        ? quota.name
        : `${context.getClass().name}:${context.getHandler().name}:${quota.name}`;
    const key = createHash('sha256').update(`${scope}:ip:${ip}`).digest('hex');
    let counter: ThrottleCounterRecord;
    try {
      counter = await this.counters.increment(
        key,
        quota.ttl,
        quota.limit,
        quota.blockDuration,
        quota.name,
      );
    } catch {
      throw new ApiException(503, ERROR_CODES.INTERNAL, 'A required dependency is unavailable', {
        reason: 'DEPENDENCY_UNAVAILABLE',
      });
    }
    const suffix = quota.name === 'global' ? '-global' : '';
    response.setHeader(`X-RateLimit-Limit${suffix}`, quota.limit);
    response.setHeader(
      `X-RateLimit-Remaining${suffix}`,
      Math.max(0, quota.limit - counter.totalHits),
    );
    response.setHeader(`X-RateLimit-Reset${suffix}`, counter.timeToExpire);
    if (counter.isBlocked) {
      response.setHeader(
        'Retry-After',
        Math.max(1, counter.timeToBlockExpire || counter.timeToExpire),
      );
      throw new ApiException(429, ERROR_CODES.RATE_LIMITED, 'Too many requests', {
        reason: 'RATE_LIMITED',
      });
    }
  }
}
