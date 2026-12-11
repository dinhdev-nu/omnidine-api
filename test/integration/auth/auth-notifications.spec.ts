import { getQueueToken } from '@nestjs/bullmq';
import { Queue, QueueEvents } from 'bullmq';
import { setTimeout } from 'node:timers/promises';
import { AppConfigService } from 'src/config/config.service';
import { EmailVerificationStore } from 'src/modules/auth/challenges/email-verification.store';
import { digest } from 'src/modules/auth/challenges/challenge.helpers';
import { AuthNotificationProducer } from 'src/modules/auth/notifications/auth-notification.producer';
import { AuthNotificationProcessor } from 'src/modules/auth/notifications/auth-notification.processor';
import { AuthNotificationMailer } from 'src/modules/auth/notifications/auth-notification-mailer';
import { AUTH_NOTIFICATION_QUEUE } from 'src/modules/auth/notifications/auth-notification-job.types';
import type { AuthNotificationJobData } from 'src/modules/auth/notifications/auth-notification-job.types';
import { authTestApp } from '../../helpers/auth-test-app';
import type { AuthTestApp } from '../../helpers/auth-test-app';

describe('Auth challenge expiry and bounded notification delivery', () => {
  let state: AuthTestApp;
  let events: QueueEvents;
  let queue: Queue<AuthNotificationJobData>;
  beforeAll(async () => {
    state = await authTestApp();
    queue = state.app.get<Queue<AuthNotificationJobData>>(getQueueToken(AUTH_NOTIFICATION_QUEUE));
    const config = state.app.get(AppConfigService).database;
    events = new QueueEvents(AUTH_NOTIFICATION_QUEUE, {
      connection: {
        host: config.redisHost,
        port: config.redisPort,
        db: config.redisDb,
        password: config.redisPassword || undefined,
      },
      prefix: queue.opts.prefix,
    });
    await events.waitUntilReady();
  }, 30_000);
  afterEach(() => jest.restoreAllMocks());
  afterAll(async () => {
    if (events) await events.close();
    if (state) await state.close();
  });

  async function issue(email: string, userId: string): Promise<AuthNotificationJobData> {
    const result = await state.app.get(EmailVerificationStore).issue({ email, userId });
    if (result.status !== 'issued' || !result.notification) throw new Error('Expected challenge');
    return result.notification;
  }

  async function deliver(data: AuthNotificationJobData, fails = false): Promise<string> {
    const worker = state.app.get(AuthNotificationProcessor).worker;
    await worker.pause();
    try {
      const job = await state.app.get(AuthNotificationProducer).enqueue(data);
      if (!job.id) throw new Error('Expected job identifier');
      const outcome = job.waitUntilFinished(events, 10_000);
      const checked = fails
        ? expect(outcome).rejects.toThrow('Injected SMTP failure')
        : expect(outcome).resolves.toBeNull();
      worker.resume();
      await checked;
      return job.id;
    } finally {
      worker.resume();
    }
  }

  it('drops stale and expired jobs, enforces real Redis TTL and delivers only the current challenge', async () => {
    const user = await state.fixture('pending');
    const store = state.app.get(EmailVerificationStore);
    const first = await issue(user.email, user._id.toHexString());
    const prefix = 'omnidine:test:auth:email_verification:';
    await state.redis.client.del(`${prefix}cooldown:${digest(user.email)}`);
    const current = await issue(user.email, user._id.toHexString());
    const mailer = jest.spyOn(state.app.get(AuthNotificationMailer), 'sendOtpMail');
    await deliver(first);
    await deliver({ ...current, expiresAt: Date.now() - 1 });
    expect(mailer).not.toHaveBeenCalled();
    await deliver(current);
    expect(await state.otp(user.email)).toBe(current.otp);
    expect(mailer).toHaveBeenCalledTimes(1);
    expect((await store.consume({ email: user.email, otp: first.otp })).status).toBe('invalid');
    const key = `${prefix}challenge:${current.challengeId}`;
    await state.redis.client.pexpire(key, 20);
    const deadline = Date.now() + 1000;
    while ((await state.redis.client.exists(key)) && Date.now() < deadline) await setTimeout(10);
    expect(await state.redis.client.exists(key)).toBe(0);
    expect((await store.consume({ email: user.email, otp: current.otp })).status).toBe('expired');
    await deliver(current);
    expect(mailer).toHaveBeenCalledTimes(1);
  });

  it('retries failed delivery exactly three times and removes failed job payloads', async () => {
    const user = await state.fixture('pending');
    const notification = await issue(user.email, user._id.toHexString());
    const mailer = jest
      .spyOn(state.app.get(AuthNotificationMailer), 'sendOtpMail')
      .mockRejectedValue(new Error('Injected SMTP failure'));
    const id = await deliver(notification, true);
    expect(mailer).toHaveBeenCalledTimes(3);
    expect(await queue.getJob(id)).toBeUndefined();
    expect(await state.app.get(EmailVerificationStore).isCurrent(notification)).toBe(true);
  });
});
