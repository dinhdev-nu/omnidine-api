import { Logger } from '@nestjs/common';
import type { BeforeApplicationShutdown } from '@nestjs/common';
import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import type { Job } from 'bullmq';
import { AuthNotificationMailer } from './auth-notification-mailer';
import { OTP_QUEUE, OTPJobName } from './auth-notification-job.types';

@Processor(OTP_QUEUE, { concurrency: 5 })
export class AuthNotificationProcessor extends WorkerHost implements BeforeApplicationShutdown {
  private readonly logger = new Logger(AuthNotificationProcessor.name);

  constructor(private readonly mailer: AuthNotificationMailer) {
    super();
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
