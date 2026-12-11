import 'reflect-metadata';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import { ExecutionContextHost } from '@nestjs/core/helpers/execution-context-host';
import { Test } from '@nestjs/testing';
import { AppConfigService } from 'src/config/config.service';
import { SKIP_THROTTLE_KEY } from 'src/infrastructure/http/decorators/skip-throttle.decorator';
import { ApiException } from 'src/infrastructure/http/exceptions/api.exception';
import { IpThrottleGuard } from 'src/infrastructure/throttling/ip-throttle.guard';
import { ThrottleCounterStore } from 'src/infrastructure/throttling/throttle-counter.store';
import type { ThrottleCounterRecord } from 'src/infrastructure/throttling/throttle-counter.store';

const allowed: ThrottleCounterRecord = {
  totalHits: 1,
  timeToExpire: 60,
  isBlocked: false,
  timeToBlockExpire: 0,
};

class TestController {}
function firstRoute(): void {}
function secondRoute(): void {}

function context(handler = firstRoute, forwarded = '198.51.100.1') {
  const response = { setHeader: jest.fn() };
  const request = {
    ip: '127.0.0.1',
    headers: { 'x-forwarded-for': forwarded },
    socket: { remoteAddress: '127.0.0.1' },
  };
  const execution = new ExecutionContextHost([request, response], TestController, handler);
  execution.setType('http');
  return { execution, response };
}

describe('IP throttle protection', () => {
  const config = new AppConfigService(
    new ConfigService({
      throttler: {
        ttl: 60_000,
        limit: 1_200,
        block_duration: 0,
        default_ttl: 60_000,
        default_limit: 1_200,
        default_block_duration: 0,
      },
    }),
  );
  let increment: jest.Mock<
    Promise<ThrottleCounterRecord>,
    Parameters<ThrottleCounterStore['increment']>
  >;
  let guard: IpThrottleGuard;

  beforeEach(async () => {
    increment = jest
      .fn<Promise<ThrottleCounterRecord>, Parameters<ThrottleCounterStore['increment']>>()
      .mockResolvedValue(allowed);
    const module = await Test.createTestingModule({
      providers: [
        IpThrottleGuard,
        Reflector,
        { provide: AppConfigService, useValue: config },
        { provide: ThrottleCounterStore, useValue: { increment } },
      ],
    }).compile();
    guard = module.get(IpThrottleGuard);
    Reflect.deleteMetadata(SKIP_THROTTLE_KEY, firstRoute);
    for (const key of ['NAME', 'LIMIT', 'TTL', 'BLOCK_DURATION'])
      Reflect.deleteMetadata(`APP:THROTTLER:CUSTOM:${key}`, firstRoute);
  });

  it('shares the global IP counter across routes while retaining independent route counters', async () => {
    await guard.canActivate(context(firstRoute).execution);
    await guard.canActivate(context(secondRoute).execution);
    expect(increment).toHaveBeenCalledTimes(4);
    expect(increment.mock.calls[0]?.[0]).toBe(increment.mock.calls[2]?.[0]);
    expect(increment.mock.calls[1]?.[0]).not.toBe(increment.mock.calls[3]?.[0]);
    expect(increment.mock.calls[0]?.slice(1)).toEqual([60_000, 1_200, 0, 'global']);
  });

  it('ignores spoofed forwarded headers and uses only the Express-resolved IP', async () => {
    await guard.canActivate(context(firstRoute, '198.51.100.1').execution);
    await guard.canActivate(context(firstRoute, '203.0.113.9').execution);
    expect(increment.mock.calls[0]?.[0]).toBe(increment.mock.calls[2]?.[0]);
  });

  it('rejects over-limit requests with a plain Retry-After in seconds', async () => {
    increment.mockResolvedValueOnce({
      totalHits: 1_201,
      timeToExpire: 43,
      isBlocked: true,
      timeToBlockExpire: 0,
    });
    const request = context();
    await expect(guard.canActivate(request.execution)).rejects.toMatchObject({
      errorCode: 'RATELIMIT_001',
    });
    expect(request.response.setHeader).toHaveBeenCalledWith('Retry-After', 43);
    expect(increment).toHaveBeenCalledTimes(1);
  });

  it('fails closed with 503 and never leaks the dependency error payload', async () => {
    increment.mockRejectedValueOnce(new Error('redis://user:secret-provider@host'));
    try {
      await guard.canActivate(context().execution);
      throw new Error('Guard must reject an unavailable counter');
    } catch (error: unknown) {
      expect(error).toBeInstanceOf(ApiException);
      if (!(error instanceof ApiException)) throw error;
      expect(error.getStatus()).toBe(503);
      expect(error.details).toEqual({ reason: 'DEPENDENCY_UNAVAILABLE' });
      expect(JSON.stringify(error.getResponse())).not.toContain('secret-provider');
    }
  });

  it('skips probe metadata before accessing Redis even when it is unavailable', async () => {
    Reflect.defineMetadata(SKIP_THROTTLE_KEY, true, firstRoute);
    increment.mockRejectedValue(new Error('Redis offline'));
    await expect(guard.canActivate(context().execution)).resolves.toBe(true);
    expect(increment).not.toHaveBeenCalled();
  });

  it('applies legacy custom route metadata in addition to the global IP quota', async () => {
    Reflect.defineMetadata('APP:THROTTLER:CUSTOM:NAME', 'login', firstRoute);
    Reflect.defineMetadata('APP:THROTTLER:CUSTOM:LIMIT', 30, firstRoute);
    Reflect.defineMetadata('APP:THROTTLER:CUSTOM:TTL', 300_000, firstRoute);
    await guard.canActivate(context().execution);
    expect(increment.mock.calls.map((call) => call[4])).toEqual(['global', 'login']);
    expect(increment.mock.calls[1]?.slice(1)).toEqual([300_000, 30, 0, 'login']);
  });
});
