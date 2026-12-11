import { Injectable } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import type { Job, Queue } from 'bullmq';
import { AppConfigService } from 'src/config/config.service';
import { ApiException } from 'src/infrastructure/http/exceptions/api.exception';
import { ERROR_CODES } from 'src/infrastructure/http/constants/error-codes';
import { AUTH_NOTIFICATION_QUEUE, AUTH_NOTIFICATION_JOB } from './auth-notification-job.types';
import type { AuthNotificationJobData } from './auth-notification-job.types';

@Injectable()
export class AuthNotificationProducer {
  constructor(
    @InjectQueue(AUTH_NOTIFICATION_QUEUE)
    private readonly queue: Pick<Queue<AuthNotificationJobData>, 'add'>,
    private readonly config: AppConfigService,
  ) {}

  async enqueue(data: AuthNotificationJobData): Promise<Job<AuthNotificationJobData>> {
    let deadline: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        this.queue.add(AUTH_NOTIFICATION_JOB, data, {
          attempts: 3,
          backoff: { type: 'exponential', delay: 1000 },
          removeOnComplete: true,
          removeOnFail: true,
        }),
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
