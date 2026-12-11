import { Test } from '@nestjs/testing';
import { getQueueToken } from '@nestjs/bullmq';
import { AUTH_NOTIFICATION_QUEUE } from 'src/modules/auth/notifications/auth-notification-job.types';
import { EmailVerificationStore } from 'src/modules/auth/challenges/email-verification.store';
import { PasswordResetStore } from 'src/modules/auth/challenges/password-reset.store';
import { ConfigService } from '@nestjs/config';
import { AppConfigService } from 'src/config/config.service';
import { AuthNotificationMailer } from 'src/modules/auth/notifications/auth-notification-mailer';
import { AuthNotificationProcessor } from 'src/modules/auth/notifications/auth-notification.processor';

function readinessGate(): { promise: Promise<void>; release: () => void } {
  let release = (): void => undefined;
  const promise = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { promise, release };
}

async function createProcessor(queueReady: Promise<void>, workerReady: Promise<void>) {
  const queue = { waitUntilReady: jest.fn().mockReturnValue(queueReady) };
  const worker = { waitUntilReady: jest.fn().mockReturnValue(workerReady) };
  const config = new AppConfigService(
    new ConfigService({
      database: {
        connectTimeoutMs: 40,
        redisCommandTimeoutMs: 10,
        redisHost: '127.0.0.1',
        redisPort: 16380,
      },
    }),
  );
  const module = await Test.createTestingModule({
    providers: [
      AuthNotificationProcessor,
      { provide: AuthNotificationMailer, useValue: { sendOtpMail: () => Promise.resolve() } },
      { provide: getQueueToken(AUTH_NOTIFICATION_QUEUE), useValue: queue },
      { provide: AppConfigService, useValue: config },
      { provide: EmailVerificationStore, useValue: { isCurrent: () => Promise.resolve(false) } },
      { provide: PasswordResetStore, useValue: { isCurrent: () => Promise.resolve(false) } },
    ],
  }).compile();
  const processor = module.get(AuthNotificationProcessor);
  // BullRegistrar normally supplies WorkerHost's worker during onModuleInit.
  Object.defineProperty(processor, 'worker', { get: () => worker });
  return processor;
}

describe('notification bootstrap readiness', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it.each(['queue', 'worker'])(
    'does not finish bootstrap while the %s initialization is pending',
    async (pending) => {
      const queue = readinessGate();
      const worker = readinessGate();
      const processor = await createProcessor(queue.promise, worker.promise);
      let bootstrapped = false;
      const starting = processor.onApplicationBootstrap().then(() => {
        bootstrapped = true;
      });

      if (pending === 'queue') worker.release();
      else queue.release();
      await jest.advanceTimersByTimeAsync(0);
      expect(bootstrapped).toBe(false);

      queue.release();
      worker.release();
      await starting;
      expect(bootstrapped).toBe(true);
      expect(jest.getTimerCount()).toBe(0);
    },
  );

  it('rejects bootstrap within its finite deadline when readiness never completes', async () => {
    const queue = readinessGate();
    const worker = readinessGate();
    const starting = (
      await createProcessor(queue.promise, worker.promise)
    ).onApplicationBootstrap();
    const rejected = expect(starting).rejects.toThrow(
      'Notification queue initialization deadline exceeded',
    );

    await jest.advanceTimersByTimeAsync(50);
    await rejected;
    expect(jest.getTimerCount()).toBe(0);
  });

  it('fails bootstrap when a queue connection rejects readiness', async () => {
    const ready = readinessGate();
    const processor = await createProcessor(
      ready.promise.then(() => {
        throw new Error('Queue readiness failed');
      }),
      Promise.resolve(),
    );
    const starting = processor.onApplicationBootstrap();
    ready.release();

    await expect(starting).rejects.toThrow('Queue readiness failed');
    expect(jest.getTimerCount()).toBe(0);
  });
});
