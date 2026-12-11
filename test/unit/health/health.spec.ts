import { Controller, Get, UnauthorizedException } from '@nestjs/common';
import type { CanActivate, ExecutionContext, INestApplication } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { getConnectionToken } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import type { TestingModule } from '@nestjs/testing';
import { AppConfigService } from 'src/config/config.service';
import { HealthController } from 'src/infrastructure/health/health.controller';
import { HealthService } from 'src/infrastructure/health/health.service';
import { IS_PUBLIC_KEY } from 'src/infrastructure/http/decorators/public.decorator';
import { RequestTimeoutInterceptor } from 'src/infrastructure/http/interceptors/request-timeout.interceptor';
import { ResponseEnvelopeInterceptor } from 'src/infrastructure/http/interceptors/response-envelope.interceptor';
import { RedisService } from 'src/infrastructure/redis/redis.service';
import { IpThrottleGuard } from 'src/infrastructure/throttling/ip-throttle.guard';
import { ThrottleCounterStore } from 'src/infrastructure/throttling/throttle-counter.store';
import type { ThrottleCounterRecord } from 'src/infrastructure/throttling/throttle-counter.store';

function dependencies() {
  const command = jest.fn<Promise<unknown>, [object, object]>().mockResolvedValue({
    setName: 'test-rs',
    isWritablePrimary: true,
  });
  const database = { admin: () => ({ command }) };
  const connection: { readyState: number; db: typeof database | undefined } = {
    readyState: 1,
    db: database,
  };
  const ping = jest.fn<Promise<string>, []>().mockResolvedValue('PONG');
  return { command, connection, ping, redis: { client: { ping } } };
}

function expectProbe(value: unknown, status: 'ok' | 'unavailable'): void {
  if (
    typeof value !== 'object' ||
    value === null ||
    !('status' in value) ||
    !('timestamp' in value) ||
    typeof value.timestamp !== 'string'
  ) {
    throw new Error('A probe must contain an ISO timestamp.');
  }
  expect(value.status).toBe(status);
  expect(new Date(value.timestamp).toISOString()).toBe(value.timestamp);
  expect(Object.keys(value).sort()).toEqual(['status', 'timestamp']);
}

async function httpGet(
  baseUrl: string,
  path: string,
): Promise<{
  readonly status: number;
  readonly headers: Headers;
  readonly body: unknown;
  readonly text: string;
}> {
  const response = await fetch(new URL(path, baseUrl), {
    signal: AbortSignal.timeout(2500),
    headers: { connection: 'close' },
  });
  const text = await response.text();
  const body: unknown = JSON.parse(text);
  return { status: response.status, headers: response.headers, body, text };
}

describe('Health service: TC-OPS-02', () => {
  let fixture: ReturnType<typeof dependencies>;
  let module: TestingModule;
  let health: HealthService;

  beforeEach(async () => {
    fixture = dependencies();
    module = await Test.createTestingModule({
      providers: [
        HealthService,
        { provide: getConnectionToken(), useValue: fixture.connection },
        { provide: RedisService, useValue: fixture.redis },
      ],
    }).compile();
    health = module.get(HealthService);
  });

  afterEach(async () => {
    jest.useRealTimers();
    await module.close();
  });

  it('keeps liveness independent from Mongo and Redis', () => {
    fixture.connection.readyState = 0;
    fixture.connection.db = undefined;
    fixture.ping.mockRejectedValue(new Error('Redis unavailable'));
    expectProbe(health.liveness(), 'ok');
    expect(fixture.command).not.toHaveBeenCalled();
    expect(fixture.ping).not.toHaveBeenCalled();
  });

  it('requires a writable replica set and a successful Redis ping', async () => {
    expectProbe(await health.readiness(), 'ok');
    expect(fixture.command).toHaveBeenCalledWith({ hello: 1 }, { timeoutMS: 900 });
    expect(fixture.ping).toHaveBeenCalledTimes(1);
  });

  it('reports a disconnected Mongo connection as unavailable', async () => {
    fixture.connection.readyState = 0;
    expectProbe(await health.readiness(), 'unavailable');
    expect(fixture.command).not.toHaveBeenCalled();
  });

  it('reports a missing Mongo database as unavailable', async () => {
    fixture.connection.db = undefined;
    expectProbe(await health.readiness(), 'unavailable');
  });

  it('hides Mongo command failures in the unavailable probe', async () => {
    fixture.command.mockRejectedValue(new Error('dependency-details-must-not-leak'));
    expectProbe(await health.readiness(), 'unavailable');
  });

  it.each([
    { name: 'standalone', hello: { isWritablePrimary: true } },
    {
      name: 'secondary',
      hello: { setName: 'test-rs', isWritablePrimary: false },
    },
    { name: 'invalid hello response', hello: null },
  ])('rejects Mongo $name', async ({ hello }) => {
    fixture.command.mockResolvedValue(hello);
    expectProbe(await health.readiness(), 'unavailable');
  });

  it('hides Redis failures in the unavailable probe', async () => {
    fixture.ping.mockRejectedValue(new Error('dependency-details-must-not-leak'));
    expectProbe(await health.readiness(), 'unavailable');
  });

  it('rejects an unexpected Redis ping response', async () => {
    fixture.ping.mockResolvedValue('not-pong');
    expectProbe(await health.readiness(), 'unavailable');
  });

  it.each(['Mongo', 'Redis'] as const)(
    'bounds a hanging %s check at exactly one second',
    async (dependency) => {
      jest.useFakeTimers();
      if (dependency === 'Mongo') {
        fixture.command.mockImplementation(() => new Promise<unknown>(() => undefined));
      } else {
        fixture.ping.mockImplementation(() => new Promise<string>(() => undefined));
      }
      let settled = false;
      const result = health.readiness().then((probe) => {
        settled = true;
        return probe;
      });
      await jest.advanceTimersByTimeAsync(999);
      expect(settled).toBe(false);
      await jest.advanceTimersByTimeAsync(1);
      expectProbe(await result, 'unavailable');
      expect(jest.getTimerCount()).toBe(0);
    },
  );
});

// The public metadata is consumed here without importing the legacy auth module.
class RequirePublicGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    if (
      this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
        context.getHandler(),
        context.getClass(),
      ])
    ) {
      return true;
    }
    throw new UnauthorizedException();
  }
}

@Controller('private-control')
class PrivateControlController {
  @Get()
  get(): { readonly status: string } {
    return { status: 'private' };
  }
}

describe('Health controller over HTTP with global guards and interceptors', () => {
  let fixture: ReturnType<typeof dependencies>;
  let app: INestApplication;
  let baseUrl: string;
  let auth: RequirePublicGuard;
  let throttle: IpThrottleGuard;
  const increment = jest.fn<
    Promise<ThrottleCounterRecord>,
    [string, number, number, number, string]
  >();

  beforeAll(async () => {
    fixture = dependencies();
    const module = await Test.createTestingModule({
      controllers: [HealthController, PrivateControlController],
      providers: [
        HealthService,
        IpThrottleGuard,
        { provide: getConnectionToken(), useValue: fixture.connection },
        { provide: RedisService, useValue: fixture.redis },
        { provide: ThrottleCounterStore, useValue: { increment } },
        {
          provide: AppConfigService,
          useValue: {
            throttler: {
              limit: 1,
              ttl: 60000,
              block_duration: 60000,
              default_limit: 1,
              default_ttl: 60000,
              default_block_duration: 60000,
            },
          },
        },
      ],
    }).compile();
    const reflector = module.get(Reflector);
    auth = new RequirePublicGuard(reflector);
    throttle = module.get(IpThrottleGuard);
    app = module.createNestApplication({ logger: false });
    app.useGlobalGuards(auth, throttle);
    app.useGlobalInterceptors(
      new RequestTimeoutInterceptor(reflector),
      new ResponseEnvelopeInterceptor(reflector),
    );
    await app.listen(0, '127.0.0.1');
    baseUrl = await app.getUrl();
  });

  beforeEach(() => {
    jest.clearAllMocks();
    fixture.connection.readyState = 1;
    fixture.command.mockResolvedValue({
      setName: 'test-rs',
      isWritablePrimary: true,
    });
    fixture.ping.mockResolvedValue('PONG');
    increment.mockRejectedValue(new Error('Throttle Redis is unavailable'));
  });

  afterAll(async () => {
    await app.close();
  });

  it('serves public raw liveness repeatedly while dependencies and throttle storage are unavailable', async () => {
    const authCall = jest.spyOn(auth, 'canActivate');
    const throttleCall = jest.spyOn(throttle, 'canActivate');
    fixture.connection.readyState = 0;
    fixture.ping.mockRejectedValue(new Error('Redis unavailable'));
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const response = await httpGet(baseUrl, '/health');
      expect(response.status).toBe(200);
      expectProbe(response.body, 'ok');
      expect(response.headers.has('x-ratelimit-limit')).toBe(false);
    }
    expect(authCall).toHaveBeenCalledTimes(2);
    expect(throttleCall).toHaveBeenCalledTimes(2);
    expect(increment).not.toHaveBeenCalled();
    expect(fixture.command).not.toHaveBeenCalled();
    expect(fixture.ping).not.toHaveBeenCalled();
  });

  it('serves public readiness as raw JSON without using throttle storage', async () => {
    const response = await httpGet(baseUrl, '/health/ready');
    expect(response.status).toBe(200);
    expectProbe(response.body, 'ok');
    expect(increment).not.toHaveBeenCalled();
  });

  it.each(['Mongo', 'Redis'] as const)(
    'returns raw HTTP 503 without exposing %s errors',
    async (dependency) => {
      const error = new Error('dependency-details-must-not-leak');
      if (dependency === 'Mongo') fixture.command.mockRejectedValue(error);
      else fixture.ping.mockRejectedValue(error);
      const response = await httpGet(baseUrl, '/health/ready');
      expect(response.status).toBe(503);
      expectProbe(response.body, 'unavailable');
      expect(response.text).not.toContain(error.message);
      expect(increment).not.toHaveBeenCalled();
    },
  );

  it('returns HTTP 503 for a hanging dependency within the readiness deadline', async () => {
    fixture.ping.mockImplementation(() => new Promise<string>(() => undefined));
    const response = await httpGet(baseUrl, '/health/ready');
    expect(response.status).toBe(503);
    expectProbe(response.body, 'unavailable');
  });

  it('actually applies the authentication guard to the undecorated control route', async () => {
    const response = await httpGet(baseUrl, '/private-control');
    expect(response.status).toBe(401);
  });
});
