import { getQueueToken } from '@nestjs/bullmq';
import { getConnectionToken } from '@nestjs/mongoose';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Job, Queue, Worker } from 'bullmq';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { request, Server } from 'node:http';
import { setTimeout } from 'node:timers/promises';
import { Types } from 'mongoose';
import type { Connection } from 'mongoose';
import { loadLocalEnvironment } from '../../scripts/local-environment';
import type { LocalEnvironment } from '../../scripts/local-environment';
import type { RedisService } from 'src/infrastructure/redis/redis.service';
import type { AuthNotificationProducer } from 'src/modules/auth/notifications/auth-notification.producer';
import type { AuthNotificationJobData } from 'src/modules/auth/notifications/auth-notification-job.types';

interface HttpResult {
  readonly status: number;
  readonly correlationId: string | undefined;
  readonly allowOrigin: string | undefined;
  readonly body: unknown;
}

interface TestState {
  readonly environment: LocalEnvironment;
  readonly baseUrl: string;
  readonly server: { readonly listening: boolean };
  readonly mongo: Connection;
  readonly redis: RedisService;
  readonly worker: Worker;
  readonly queue: Queue<AuthNotificationJobData>;
  readonly producer: AuthNotificationProducer;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function expectProbe(result: HttpResult, status: 'ok' | 'unavailable'): void {
  if (!isRecord(result.body)) throw new Error('Probe must return a JSON object.');
  expect(Object.keys(result.body).sort()).toEqual(['status', 'timestamp']);
  expect(result.body.status).toBe(status);
  if (typeof result.body.timestamp !== 'string') throw new Error('Probe timestamp is missing.');
  expect(new Date(result.body.timestamp).toISOString()).toBe(result.body.timestamp);
  expect(result.correlationId).toEqual(expect.any(String));
}

describe('backend foundation through the real application', () => {
  let application: NestExpressApplication | undefined;
  let state: TestState | undefined;
  let workerClosed = false;

  function current(): TestState {
    if (!state) throw new Error('The dedicated test application has not started.');
    return state;
  }

  function allowedOrigin(): string {
    const origin = current().environment.values.CORS_ORIGIN?.split(',')[0]?.trim();
    if (!origin) throw new Error('The dedicated test profile must configure a CORS origin.');
    return origin;
  }

  async function get(path: string, correlationId?: string): Promise<HttpResult> {
    const response = await fetch(`${current().baseUrl}${path}`, {
      headers: {
        Connection: 'close',
        Origin: allowedOrigin(),
        ...(correlationId ? { 'X-Correlation-ID': correlationId } : {}),
      },
      signal: AbortSignal.timeout(3000),
    });
    const body: unknown = await response.json();
    return {
      status: response.status,
      correlationId: response.headers.get('x-correlation-id') ?? undefined,
      allowOrigin: response.headers.get('access-control-allow-origin') ?? undefined,
      body,
    };
  }

  function postBytes(body: Buffer, contentType: string, chunked = false): Promise<HttpResult> {
    return new Promise((resolve, reject) => {
      const outgoing = request(
        new URL('/auths/change-password', current().baseUrl),
        {
          method: 'POST',
          agent: false,
          headers: {
            'Content-Type': contentType,
            Origin: allowedOrigin(),
            ...(chunked ? { 'Transfer-Encoding': 'chunked' } : { 'Content-Length': body.length }),
          },
        },
        (response) => {
          let text = '';
          response.setEncoding('utf8');
          response.on('data', (chunk: string) => {
            text += chunk;
          });
          response.once('error', reject);
          response.once('end', () => {
            try {
              const parsed: unknown = JSON.parse(text);
              const correlation = response.headers['x-correlation-id'];
              const origin = response.headers['access-control-allow-origin'];
              resolve({
                status: response.statusCode ?? 0,
                correlationId: typeof correlation === 'string' ? correlation : undefined,
                allowOrigin: typeof origin === 'string' ? origin : undefined,
                body: parsed,
              });
            } catch {
              reject(new Error('The HTTP boundary did not return JSON.'));
            }
          });
        },
      );
      outgoing.once('error', reject);
      outgoing.setTimeout(5000, () =>
        outgoing.destroy(new Error('HTTP boundary deadline exceeded')),
      );
      if (chunked) {
        outgoing.write(body.subarray(0, 64 * 1024));
        outgoing.end(body.subarray(64 * 1024));
      } else outgoing.end(body);
    });
  }

  function expectPayloadLimit(result: HttpResult): void {
    expect(result.status).toBe(413);
    expect(result.body).toMatchObject({
      success: false,
      errorCode: 'VALIDATION_001',
      details: { reason: 'PAYLOAD_TOO_LARGE' },
    });
    expect(result.correlationId).toEqual(expect.any(String));
    expect(result.allowOrigin).toBe(allowedOrigin());
  }

  async function ownMailIds(recipient: string): Promise<string[]> {
    const inbox = current().environment.inboxUrl;
    const response = await fetch(
      `${inbox}/api/v1/search?query=${encodeURIComponent(`to:${recipient}`)}`,
      { signal: AbortSignal.timeout(3000) },
    );
    if (!response.ok) throw new Error('The selected local inbox search failed.');
    const result: unknown = await response.json();
    if (!isRecord(result) || !Array.isArray(result.messages))
      throw new Error('The selected inbox returned an invalid message list.');
    const ids: string[] = [];
    const messages: unknown[] = result.messages;
    for (const message of messages) {
      if (!isRecord(message) || typeof message.ID !== 'string' || !Array.isArray(message.To))
        continue;
      if (message.To.some((target: unknown) => isRecord(target) && target.Address === recipient))
        ids.push(message.ID);
    }
    return ids;
  }

  beforeAll(async () => {
    const envFile = process.env.OMNIDINE_ENV_FILE;
    if (process.env.OMNIDINE_PROFILE !== 'test' || process.env.NODE_ENV !== 'test' || !envFile) {
      throw new Error('Use test:e2e with an explicit dedicated test profile and env file.');
    }
    const environment = await loadLocalEnvironment({ profile: 'test', envFile });
    if (
      environment.values.EMAIL_TRANSPORT !== 'inbox' ||
      environment.values.UPLOAD_ENABLED !== 'false' ||
      process.env.MONGO_URI !== environment.mongoUri ||
      process.env.REDIS_PORT !== String(environment.target.redisPort)
    ) {
      throw new Error('The process must use the exact isolated inbox/test environment.');
    }
    // Import only after the explicit environment boundary has succeeded: ConfigModule cannot select .env.
    const { createApplication } = await import('src/main');
    const { RedisService } = await import('src/infrastructure/redis/redis.service');
    const { AuthNotificationProducer } = await import(
      'src/modules/auth/notifications/auth-notification.producer'
    );
    const { AuthNotificationProcessor } = await import(
      'src/modules/auth/notifications/auth-notification.processor'
    );
    const { AUTH_NOTIFICATION_QUEUE } = await import(
      'src/modules/auth/notifications/auth-notification-job.types'
    );
    application = await createApplication();
    await application.listen(0, '127.0.0.1');
    const server: unknown = application.getHttpServer();
    if (!(server instanceof Server))
      throw new Error('The application must expose its real HTTP server.');
    const address = server.address();
    if (!address || typeof address === 'string')
      throw new Error('An ephemeral loopback listener is required.');
    const worker = application.get(AuthNotificationProcessor).worker;
    worker.once('closed', () => {
      workerClosed = true;
    });
    state = {
      environment,
      server,
      baseUrl: `http://127.0.0.1:${address.port}`,
      mongo: application.get<Connection>(getConnectionToken()),
      redis: application.get(RedisService),
      worker,
      queue: application.get<Queue<AuthNotificationJobData>>(
        getQueueToken(AUTH_NOTIFICATION_QUEUE),
      ),
      producer: application.get(AuthNotificationProducer),
    };
  }, 30_000);

  afterAll(async () => {
    if (!application) return;
    if (!state) {
      await application.close();
      return;
    }
    const closingState = state;
    const queueClient = await closingState.queue.client;
    const { AppLoggerService } = await import('src/infrastructure/logging/logger.service');
    const { InboxEmailTransport } = await import('src/infrastructure/email/inbox-email.transport');
    const logger = application.get(AppLoggerService);
    const inbox = application.get(InboxEmailTransport);
    let inboxClosed = false;
    const stoppedStates: unknown[] = [];
    const inboxObserver = jest.spyOn(inbox, 'onApplicationShutdown').mockImplementation(() => {
      InboxEmailTransport.prototype.onApplicationShutdown.call(inbox);
      inboxClosed = true;
    });
    const markerObserver = jest.spyOn(logger, 'log').mockImplementation((message, ...metadata) => {
      if (metadata.some((entry) => isRecord(entry) && entry.event === 'application.stopped')) {
        stoppedStates.push({
          httpListening: closingState.server.listening,
          mongoReadyState: closingState.mongo.readyState,
          redisStatus: closingState.redis.client.status,
          queueStatus: queueClient.status,
          workerClosed,
          workerRunning: closingState.worker.isRunning(),
          inboxClosed,
        });
      }
      AppLoggerService.prototype.log.call(logger, message, ...metadata);
    });
    try {
      await application.close();
      expect(stoppedStates).toEqual([
        {
          httpListening: false,
          mongoReadyState: 0,
          redisStatus: 'end',
          queueStatus: 'end',
          workerClosed: true,
          workerRunning: false,
          inboxClosed: true,
        },
      ]);
      expect(closingState.queue.closing).toBeDefined();
      await closingState.queue.closing;
      await expect(
        fetch(`${closingState.baseUrl}/health`, { signal: AbortSignal.timeout(1000) }),
      ).rejects.toThrow();
    } finally {
      markerObserver.mockRestore();
      inboxObserver.mockRestore();
    }
  }, 15_000);

  it('returns raw public probes and preserves correlation IDs on the real listener', async () => {
    const correlationId = `b2-${randomUUID()}`;
    const liveness = await get('/health', correlationId);
    expect(liveness.status).toBe(200);
    expect(liveness.correlationId).toBe(correlationId);
    expectProbe(liveness, 'ok');
    const readiness = await get('/health/ready');
    expect(readiness.status).toBe(200);
    expectProbe(readiness, 'ok');
  });

  it('keeps the global auth guard enabled on a protected legacy route', async () => {
    const response = await get('/users/me');
    expect(response.status).toBe(401);
    expect(response.allowOrigin).toBe(allowedOrigin());
    expect(response.body).toMatchObject({
      success: false,
      errorCode: 'AUTH_001',
      path: '/users/me',
      correlationId: response.correlationId,
    });
  });

  it.each([
    ['malformed JSON', '{"secret":"do-not-echo"', 'application/json'],
    ['unsupported charset', '{"secret":"do-not-echo"}', 'application/json; charset=iso-8859-1'],
  ])(
    'returns a readable canonical 400 for %s before any feature handler',
    async (_case, body, contentType) => {
      const response = await postBytes(Buffer.from(body), contentType);
      expect(response.status).toBe(400);
      expect(response.allowOrigin).toBe(allowedOrigin());
      expect(response.correlationId).toEqual(expect.any(String));
      expect(response.body).toMatchObject({
        success: false,
        errorCode: 'VALIDATION_001',
        details: { reason: 'INVALID_PAYLOAD' },
        correlationId: response.correlationId,
      });
      expect(JSON.stringify(response.body)).not.toContain('do-not-echo');
    },
  );

  it('answers a CORS preflight before parsing or authentication', async () => {
    const response = await fetch(`${current().baseUrl}/auths/change-password`, {
      method: 'OPTIONS',
      headers: {
        Origin: allowedOrigin(),
        'Access-Control-Request-Method': 'POST',
        'Access-Control-Request-Headers': 'Content-Type,X-Correlation-ID',
      },
      signal: AbortSignal.timeout(3000),
    });
    expect(response.status).toBe(204);
    expect(response.headers.get('access-control-allow-origin')).toBe(allowedOrigin());
    expect(response.headers.get('access-control-allow-credentials')).toBe('true');
  });

  it('rejects JSON above 1 MiB with Content-Length before reaching a feature handler', async () => {
    expectPayloadLimit(
      await postBytes(
        Buffer.from(JSON.stringify({ padding: 'x'.repeat(1024 * 1024) })),
        'application/json',
      ),
    );
  });

  it('rejects JSON above 1 MiB with chunked transfer before reaching a feature handler', async () => {
    expectPayloadLimit(
      await postBytes(
        Buffer.from(JSON.stringify({ padding: 'x'.repeat(1024 * 1024) })),
        'application/json',
        true,
      ),
    );
  });

  it('rejects multipart above 6 MiB when Content-Length is known', async () => {
    expectPayloadLimit(
      await postBytes(
        Buffer.alloc(6 * 1024 * 1024 + 1, 'x'),
        'multipart/form-data; boundary=b2-boundary',
      ),
    );
  });

  it('keeps liveness available and fails readiness and protected quota when its Redis client is down', async () => {
    const client = current().redis.client;
    const ended = once(client, 'end');
    client.disconnect();
    await ended;
    try {
      const live = await get('/health');
      expect(live.status).toBe(200);
      expectProbe(live, 'ok');
      const started = performance.now();
      const ready = await get('/health/ready');
      expect(performance.now() - started).toBeLessThan(1200);
      expect(ready.status).toBe(503);
      expectProbe(ready, 'unavailable');
      const protectedResponse = await get('/users/me');
      expect(protectedResponse.status).toBe(503);
      expect(protectedResponse.body).toMatchObject({
        success: false,
        errorCode: 'INTERNAL_001',
        details: { reason: 'DEPENDENCY_UNAVAILABLE' },
      });
    } finally {
      await client.connect();
      expect(await client.ping()).toBe('PONG');
    }
    expect((await get('/health/ready')).status).toBe(200);
  }, 10_000);

  it('keeps liveness available when its Mongo connection is closed and recovers after reopen', async () => {
    const { mongo, environment } = current();
    await mongo.close(true);
    try {
      expect((await get('/health')).status).toBe(200);
      const started = performance.now();
      const ready = await get('/health/ready');
      expect(performance.now() - started).toBeLessThan(1200);
      expect(ready.status).toBe(503);
      expectProbe(ready, 'unavailable');
    } finally {
      await mongo.openUri(environment.mongoUri, {
        serverSelectionTimeoutMS: 5000,
        connectTimeoutMS: 5000,
        socketTimeoutMS: 10_000,
        bufferCommands: false,
      });
    }
    expect((await get('/health/ready')).status).toBe(200);
  }, 10_000);

  it('delivers one uniquely addressed queue job to the local inbox and cleans only that mail/job', async () => {
    const { producer, queue, environment } = current();
    const recipient = `b2-${randomUUID()}@omnidine.test`;
    let job: Job<AuthNotificationJobData> | undefined;
    try {
      const { EmailVerificationStore } = await import(
        'src/modules/auth/challenges/email-verification.store'
      );
      if (!application) throw new Error('The test application is unavailable');
      const challenge = await application
        .get(EmailVerificationStore)
        .issue({ email: recipient, userId: new Types.ObjectId().toHexString() });
      if (challenge.status !== 'issued' || !challenge.notification)
        throw new Error('The smoke challenge was not issued');
      job = await producer.enqueue(challenge.notification);
      const deadline = Date.now() + 10_000;
      let ids: string[] = [];
      while (Date.now() < deadline) {
        ids = await ownMailIds(recipient);
        if (ids.length > 0 && job.id && !(await queue.getJob(job.id))) break;
        await setTimeout(50);
      }
      expect(ids.length).toBeGreaterThan(0);
      if (!job.id) throw new Error('The smoke queue job did not receive an ID.');
      expect(await queue.getJob(job.id)).toBeUndefined();
    } finally {
      if (job?.id) {
        const remaining = await queue.getJob(job.id);
        if (remaining) await remaining.remove();
      }
      const ids = await ownMailIds(recipient);
      if (ids.length > 0) {
        const response = await fetch(`${environment.inboxUrl}/api/v1/messages`, {
          method: 'DELETE',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ IDs: ids }),
          signal: AbortSignal.timeout(3000),
        });
        expect(response.ok).toBe(true);
      }
      expect(await ownMailIds(recipient)).toEqual([]);
    }
  }, 20_000);
});
