import { Injectable } from '@nestjs/common';
import { AppConfigService } from 'src/config/config.service';
import { RedisService } from 'src/infrastructure/redis/redis.service';
import { AUTH_POLICY } from '../auth.constants';
import type { AuthNotificationJobData } from '../notifications/auth-notification-job.types';
import {
  challengePrefix,
  createChallenge,
  digest,
  hashChallengeOtp,
  runChallengeScript,
  verificationFailure,
  challengeUnavailable,
} from './challenge.helpers';
import type {
  ChallengeIssueInput,
  ChallengeCooldown,
  ChallengeVerificationFailure,
} from './challenge.helpers';
import {
  CURRENT_CHALLENGE_SCRIPT,
  ISSUE_CHALLENGE_SCRIPT,
  VERIFY_EMAIL_CHALLENGE_SCRIPT,
} from './challenge.scripts';

@Injectable()
export class EmailVerificationStore {
  constructor(
    private readonly redis: RedisService,
    private readonly config: AppConfigService,
  ) {}

  async issue(
    input: ChallengeIssueInput,
  ): Promise<
    { status: 'issued'; notification: AuthNotificationJobData | null } | ChallengeCooldown
  > {
    const prefix = challengePrefix(this.config, 'email_verification');
    const { record, notification, ageSeconds } = createChallenge(
      input,
      'email_verification',
      this.config,
    );
    const [status, detail] = await runChallengeScript(
      this.redis,
      ISSUE_CHALLENGE_SCRIPT,
      [
        `${prefix}current:${record.emailDigest}`,
        `${prefix}challenge:${record.challengeId}`,
        `${prefix}cooldown:${record.emailDigest}`,
      ],
      [
        `${prefix}challenge:`,
        record.challengeId,
        JSON.stringify(record),
        ageSeconds,
        AUTH_POLICY.sendCooldownSeconds,
      ],
    );
    if (status === 'COOLDOWN') return { status: 'cooldown', retryAfterSeconds: Number(detail) };
    if (status !== 'ISSUED') throw challengeUnavailable();
    return { status: 'issued', notification };
  }

  async consume(input: {
    email: string;
    otp: string;
  }): Promise<{ status: 'verified'; userId: string } | ChallengeVerificationFailure> {
    const prefix = challengePrefix(this.config, 'email_verification');
    const currentKey = `${prefix}current:${digest(input.email)}`;
    let challengeId: string | null;
    try {
      challengeId = await this.redis.client.get(currentKey);
    } catch {
      throw challengeUnavailable();
    }
    if (!challengeId) return { status: 'expired' };
    const [status, detail] = await runChallengeScript(
      this.redis,
      VERIFY_EMAIL_CHALLENGE_SCRIPT,
      [`${prefix}challenge:${challengeId}`, currentKey],
      [
        challengeId,
        'email_verification',
        hashChallengeOtp(
          this.config.jwt.otpHashSecret,
          'email_verification',
          challengeId,
          input.otp,
        ),
        Date.now(),
        AUTH_POLICY.otpMaxAttempts,
      ],
    );
    return status === 'VERIFIED'
      ? { status: 'verified', userId: detail }
      : verificationFailure(status, detail);
  }

  async isCurrent(job: AuthNotificationJobData): Promise<boolean> {
    const prefix = challengePrefix(this.config, 'email_verification');
    const [status] = await runChallengeScript(
      this.redis,
      CURRENT_CHALLENGE_SCRIPT,
      [`${prefix}challenge:${job.challengeId}`, `${prefix}current:${digest(job.email)}`],
      [job.challengeId, job.purpose, job.userId, job.expiresAt, Date.now()],
    );
    return status === 'CURRENT';
  }
}
