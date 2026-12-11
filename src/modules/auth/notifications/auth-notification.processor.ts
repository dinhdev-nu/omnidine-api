import { Logger } from '@nestjs/common';
import type { BeforeApplicationShutdown, OnApplicationBootstrap } from '@nestjs/common';
import { InjectQueue, OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import type { Job, Queue } from 'bullmq';
import { AppConfigService } from 'src/config/config.service';
import { AuthNotificationMailer } from './auth-notification-mailer';
import { AUTH_NOTIFICATION_QUEUE, AUTH_NOTIFICATION_JOB } from './auth-notification-job.types';
import type { AuthNotificationJobData } from './auth-notification-job.types';
import { EmailVerificationStore } from '../challenges/email-verification.store';
import { PasswordResetStore } from '../challenges/password-reset.store';

@Processor(AUTH_NOTIFICATION_QUEUE, { concurrency: 5 })
export class AuthNotificationProcessor
  extends WorkerHost
  implements OnApplicationBootstrap, BeforeApplicationShutdown
{
  private readonly logger = new Logger(AuthNotificationProcessor.name);

  constructor(
    private readonly mailer: AuthNotificationMailer,
    @InjectQueue(AUTH_NOTIFICATION_QUEUE) private readonly queue: Pick<Queue, 'waitUntilReady'>,
    private readonly config: AppConfigService,
    private readonly verification: EmailVerificationStore,
    private readonly recovery: PasswordResetStore,
  ) {
    super();
  }

  async onApplicationBootstrap(): Promise<void> {
    let deadline: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        // Worker readiness includes its command and blocking connections, after their INFO checks.
        Promise.all([this.queue.waitUntilReady(), this.worker.waitUntilReady()]),
        new Promise<never>((_, reject) => {
          deadline = setTimeout(
            () => reject(new Error('Notification queue initialization deadline exceeded')),
            this.config.database.connectTimeoutMs + this.config.database.redisCommandTimeoutMs,
          );
        }),
      ]);
    } finally {
      if (deadline) clearTimeout(deadline);
    }
  }

  async process(job: Job<unknown>): Promise<void> {
    const data = job.data;
    if (
      job.name !== AUTH_NOTIFICATION_JOB ||
      typeof data !== 'object' ||
      data === null ||
      !('email' in data) ||
      typeof data.email !== 'string' ||
      !('otp' in data) ||
      typeof data.otp !== 'string' ||
      !/^\d{6}$/u.test(data.otp) ||
      !('purpose' in data) ||
      (data.purpose !== 'email_verification' && data.purpose !== 'password_reset') ||
      !('challengeId' in data) ||
      typeof data.challengeId !== 'string' ||
      !('userId' in data) ||
      typeof data.userId !== 'string' ||
      !('expiresAt' in data) ||
      typeof data.expiresAt !== 'number'
    ) {
      throw new Error('Unsupported or invalid notification job');
    }
    const notification: AuthNotificationJobData = {
      email: data.email,
      otp: data.otp,
      purpose: data.purpose,
      challengeId: data.challengeId,
      userId: data.userId,
      expiresAt: data.expiresAt,
    };
    if (data.expiresAt <= Date.now()) return;
    const current =
      data.purpose === 'email_verification'
        ? await this.verification.isCurrent(notification)
        : await this.recovery.isCurrent(notification);
    if (current) await this.mailer.sendOtpMail(data.email, data.purpose, data.otp);
  }

  @OnWorkerEvent('failed')
  onFailed(job: Job<unknown> | undefined): void {
    this.logger.warn({ event: 'notification.failed', jobId: job?.id });
  }

  async beforeApplicationShutdown(): Promise<void> {
    // Bull's later shutdown hook reuses this close promise without waiting for an active SMTP job.
    await this.worker.close(true);
  }
}
