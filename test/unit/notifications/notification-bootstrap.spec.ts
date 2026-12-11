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

function createProcessor(queueReady: Promise<void>, workerReady: Promise<void>) {
  const queue = { waitUntilReady: jest.fn().mockReturnValue(queueReady) };
  const worker = { waitUntilReady: jest.fn().mockReturnValue(workerReady) };
  const processor = new AuthNotificationProcessor(
    new AuthNotificationMailer({ send: () => Promise.resolve() }),
    queue,
    new AppConfigService(
      new ConfigService({ database: { connectTimeoutMs: 40, redisCommandTimeoutMs: 10 } }),
    ),
  );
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
      const processor = createProcessor(queue.promise, worker.promise);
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
    const starting = createProcessor(queue.promise, worker.promise).onApplicationBootstrap();
    const rejected = expect(starting).rejects.toThrow(
      'Notification queue initialization deadline exceeded',
    );

    await jest.advanceTimersByTimeAsync(50);
    await rejected;
    expect(jest.getTimerCount()).toBe(0);
  });

  it('fails bootstrap when a queue connection rejects readiness', async () => {
    const starting = createProcessor(
      Promise.reject(new Error('Queue readiness failed')),
      Promise.resolve(),
    ).onApplicationBootstrap();

    await expect(starting).rejects.toThrow('Queue readiness failed');
    expect(jest.getTimerCount()).toBe(0);
  });
});
