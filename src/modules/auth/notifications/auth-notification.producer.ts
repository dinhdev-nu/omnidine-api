import { Injectable } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import type { Job, Queue } from 'bullmq';
import { AppConfigService } from 'src/config/config.service';
import { ApiException } from 'src/infrastructure/http/exceptions/api.exception';
import { ERROR_CODES } from 'src/infrastructure/http/constants/error-codes';
import { OTP_QUEUE, OTPJobName } from './auth-notification-job.types';
import type {
  OTPJobData,
  SendMailOTPJobData,
  SendSMSOTPJobData,
} from './auth-notification-job.types';

@Injectable()
export class AuthNotificationProducer {
  constructor(
    @InjectQueue(OTP_QUEUE) private readonly queue: Pick<Queue<OTPJobData>, 'add'>,
    private readonly config: AppConfigService,
  ) {}

  async sendMailOTP(data: SendMailOTPJobData): Promise<Job<OTPJobData>> {
    return this.enqueue(OTPJobName.SEND_MAIL_OTP, data);
  }

  async sendSMSOTP(data: SendSMSOTPJobData): Promise<Job<OTPJobData>> {
    return this.enqueue(OTPJobName.SEND_SMS_OTP, data);
  }

  private async enqueue(name: string, data: OTPJobData): Promise<Job<OTPJobData>> {
    let deadline: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        this.queue.add(name, data),
        new Promise<never>((_, reject) => {
          deadline = setTimeout(
            () => reject(new Error('Queue command deadline exceeded')),
            this.config.database.redisCommandTimeoutMs,
          );
        }),
      ]);
    } catch {
      throw new ApiException(503, ERROR_CODES.INTERNAL, 'Notification service is unavailable.', {
        reason: 'DEPENDENCY_UNAVAILABLE',
      });
    } finally {
      if (deadline) clearTimeout(deadline);
    }
  }
}
