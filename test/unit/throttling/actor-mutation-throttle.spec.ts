import 'reflect-metadata';
import { ConfigService } from '@nestjs/config';
import { ExecutionContextHost } from '@nestjs/core/helpers/execution-context-host';
import { Test } from '@nestjs/testing';
import { AppConfigService } from 'src/config/config.service';
import { ApiException } from 'src/infrastructure/http/exceptions/api.exception';
import { ActorMutationThrottleGuard } from 'src/infrastructure/throttling/actor-mutation-throttle.guard';
import { ThrottleCounterStore } from 'src/infrastructure/throttling/throttle-counter.store';
import type { ThrottleCounterRecord } from 'src/infrastructure/throttling/throttle-counter.store';

const allowed: ThrottleCounterRecord = {
  totalHits: 1,
  timeToExpire: 43,
  isBlocked: false,
  timeToBlockExpire: 0,
};

class TestController {}
function firstRoute(): void {}
function secondRoute(): void {}

function context(
  options: {
    userId?: string;
    restaurantId?: string;
    method?: string;
    handler?: () => void;
    ip?: string;
  } = {},
) {
  const response = { setHeader: jest.fn() };
  const request = {
    method: options.method ?? 'PATCH',
    ip: options.ip ?? '127.0.0.1',
    ...(options.userId === undefined ? {} : { actor: { userId: options.userId } }),
    ...(options.restaurantId === undefined
      ? {}
      : { restaurant: { restaurantId: options.restaurantId } }),
  };
  const execution = new ExecutionContextHost(
    [request, response],
    TestController,
    options.handler ?? firstRoute,
  );
  execution.setType('http');
  return { execution, response };
}

describe('Private mutation actor/restaurant quota', () => {
  let increment: jest.Mock<
    Promise<ThrottleCounterRecord>,
    Parameters<ThrottleCounterStore['increment']>
  >;
  let guard: ActorMutationThrottleGuard;

  beforeEach(async () => {
    increment = jest
      .fn<Promise<ThrottleCounterRecord>, Parameters<ThrottleCounterStore['increment']>>()
      .mockResolvedValue(allowed);
    const config = new AppConfigService(
      new ConfigService({
        throttler: { private_mutation_ttl: 12_000, private_mutation_limit: 7 },
      }),
    );
    const module = await Test.createTestingModule({
      providers: [
        ActorMutationThrottleGuard,
        { provide: AppConfigService, useValue: config },
        { provide: ThrottleCounterStore, useValue: { increment } },
      ],
    }).compile();
    guard = module.get(ActorMutationThrottleGuard);
  });

  it('isolates users, restaurants and operations while keeping the same identity across IPs', async () => {
    const same = { userId: 'actor-a', restaurantId: 'restaurant-a' };
    for (const options of [
      same,
      { ...same, ip: '198.51.100.42' },
      { ...same, userId: 'actor-b' },
      { ...same, restaurantId: 'restaurant-b' },
      { ...same, handler: secondRoute },
      { userId: 'actor-a' },
    ])
      await expect(guard.canActivate(context(options).execution)).resolves.toBe(true);
    const keys = increment.mock.calls.map((call) => call[0]);
    expect(keys[0]).toBe(keys[1]);
    expect(new Set(keys).size).toBe(5);
    for (const key of keys) {
      expect(key).toMatch(/^[a-f0-9]{64}$/u);
      expect(key).not.toContain('actor-a');
      expect(key).not.toContain('restaurant-a');
    }
    expect(increment.mock.calls[0]?.slice(1)).toEqual([12_000, 7, 0, 'private-mutation']);
  });

  it('does not charge reads, anonymous public requests or non-HTTP contexts', async () => {
    increment.mockRejectedValue(new Error('Redis offline'));
    for (const method of ['GET', 'HEAD', 'OPTIONS'])
      await expect(
        guard.canActivate(context({ userId: 'actor-a', method }).execution),
      ).resolves.toBe(true);
    await expect(guard.canActivate(context({ method: 'POST' }).execution)).resolves.toBe(true);
    const socket = context({ userId: 'actor-a' }).execution;
    socket.setType('ws');
    await expect(guard.canActivate(socket)).resolves.toBe(true);
    expect(increment).not.toHaveBeenCalled();
  });

  it.each([43, 0])(
    'returns 429 with positive Retry-After when the remaining window is %i',
    async (remaining) => {
      increment.mockResolvedValueOnce({
        ...allowed,
        totalHits: 8,
        timeToExpire: remaining,
        isBlocked: true,
      });
      const request = context({ userId: 'actor-a', restaurantId: 'restaurant-a' });
      try {
        await guard.canActivate(request.execution);
        throw new Error('Expected quota rejection.');
      } catch (error: unknown) {
        expect(error).toBeInstanceOf(ApiException);
        if (!(error instanceof ApiException)) throw error;
        expect(error.getStatus()).toBe(429);
        expect(error.errorCode).toBe('RATELIMIT_001');
        expect(error.retryAfterSeconds).toBe(Math.max(1, remaining));
        expect(request.response.setHeader).toHaveBeenCalledWith(
          'Retry-After',
          Math.max(1, remaining),
        );
        expect(JSON.stringify(error.getResponse())).not.toContain('actor-a');
      }
    },
  );

  it('fails closed on Redis errors without exposing dependency payloads', async () => {
    increment.mockRejectedValueOnce(new Error('redis://user:secret-provider@host'));
    try {
      await guard.canActivate(context({ userId: 'actor-a' }).execution);
      throw new Error('Expected dependency rejection.');
    } catch (error: unknown) {
      expect(error).toBeInstanceOf(ApiException);
      if (!(error instanceof ApiException)) throw error;
      expect(error.getStatus()).toBe(503);
      expect(error.details).toEqual({ reason: 'DEPENDENCY_UNAVAILABLE' });
      expect(JSON.stringify(error.getResponse())).not.toContain('secret-provider');
    }
  });
});
