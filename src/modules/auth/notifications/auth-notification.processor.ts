import { Logger } from '@nestjs/common';
import type { BeforeApplicationShutdown, OnApplicationBootstrap } from '@nestjs/common';
import { InjectQueue, OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import type { Job, Queue } from 'bullmq';
import { AppConfigService } from 'src/config/config.service';
import { AuthNotificationMailer } from './auth-notification-mailer';
import { OTP_QUEUE, OTPJobName } from './auth-notification-job.types';

@Processor(OTP_QUEUE, { concurrency: 5 })
export class AuthNotificationProcessor
  extends WorkerHost
  implements OnApplicationBootstrap, BeforeApplicationShutdown
{
  private readonly logger = new Logger(AuthNotificationProcessor.name);

  constructor(
    private readonly mailer: AuthNotificationMailer,
    @InjectQueue(OTP_QUEUE) private readonly queue: Pick<Queue, 'waitUntilReady'>,
    private readonly config: AppConfigService,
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
      job.name !== OTPJobName.SEND_MAIL_OTP ||
      typeof data !== 'object' ||
      data === null ||
      !('email' in data) ||
      typeof data.email !== 'string' ||
      !('otp' in data) ||
      typeof data.otp !== 'string'
    ) {
      throw new Error('Unsupported or invalid notification job');
    }
    await this.mailer.sendOtpMail(data.email, 'Xác thực OTP', data.otp);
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
