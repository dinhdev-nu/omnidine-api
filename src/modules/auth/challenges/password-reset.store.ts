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
  newOpaqueToken,
  readResetReference,
} from './challenge.helpers';
import type {
  ChallengeIssueInput,
  ChallengeCooldown,
  ChallengeVerificationFailure,
} from './challenge.helpers';
import {
  CURRENT_CHALLENGE_SCRIPT,
  ISSUE_CHALLENGE_SCRIPT,
  VERIFY_RESET_CHALLENGE_SCRIPT,
  RESET_SUBJECT_SCRIPT,
  CONSUME_RESET_GRANT_SCRIPT,
} from './challenge.scripts';

@Injectable()
export class PasswordResetStore {
  constructor(
    private readonly redis: RedisService,
    private readonly config: AppConfigService,
  ) {}
  private get prefix(): string {
    return challengePrefix(this.config, 'password_reset');
  }

  async issue(input: ChallengeIssueInput): Promise<
    | {
        status: 'issued';
        sessionToken: string;
        expiresIn: number;
        notification: AuthNotificationJobData | null;
      }
    | ChallengeCooldown
  > {
    const sessionToken = newOpaqueToken();
    const sessionKey = `${this.prefix}session:${digest(sessionToken)}`;
    const { record, notification, ageSeconds } = createChallenge(
      input,
      'password_reset',
      this.config,
      sessionKey,
    );
    const [status, detail] = await runChallengeScript(
      this.redis,
      ISSUE_CHALLENGE_SCRIPT,
      [
        `${this.prefix}current:${record.emailDigest}`,
        `${this.prefix}challenge:${record.challengeId}`,
        `${this.prefix}cooldown:${record.emailDigest}`,
        sessionKey,
      ],
      [
        `${this.prefix}challenge:`,
        record.challengeId,
        JSON.stringify(record),
        ageSeconds,
        AUTH_POLICY.sendCooldownSeconds,
        JSON.stringify({ challengeId: record.challengeId, emailDigest: record.emailDigest }),
      ],
    );
    if (status === 'COOLDOWN') return { status: 'cooldown', retryAfterSeconds: Number(detail) };
    if (status !== 'ISSUED') throw challengeUnavailable();
    return { status: 'issued', sessionToken, expiresIn: ageSeconds, notification };
  }

  async getSubject(sessionToken: string): Promise<{ userId: string | null } | null> {
    const reference = await readResetReference(
      this.redis,
      `${this.prefix}session:${digest(sessionToken)}`,
    );
    if (!reference) return null;
    const [status, detail] = await runChallengeScript(
      this.redis,
      RESET_SUBJECT_SCRIPT,
      [
        `${this.prefix}challenge:${reference.challengeId}`,
        `${this.prefix}current:${reference.emailDigest}`,
      ],
      [reference.challengeId, Date.now()],
    );
    return status === 'SUBJECT' ? { userId: detail || null } : null;
  }

  async verifyAndIssueGrant(input: {
    sessionToken: string;
    otp: string;
    eligibleUserId: string | null;
  }): Promise<
    { status: 'verified'; resetGrant: string; expiresIn: number } | ChallengeVerificationFailure
  > {
    const reference = await readResetReference(
      this.redis,
      `${this.prefix}session:${digest(input.sessionToken)}`,
    );
    if (!reference) return { status: 'expired' };
    const resetGrant = newOpaqueToken();
    const [status, detail] = await runChallengeScript(
      this.redis,
      VERIFY_RESET_CHALLENGE_SCRIPT,
      [
        `${this.prefix}challenge:${reference.challengeId}`,
        `${this.prefix}current:${reference.emailDigest}`,
        `${this.prefix}grant:${digest(resetGrant)}`,
      ],
      [
        reference.challengeId,
        'password_reset',
        hashChallengeOtp(
          this.config.jwt.otpHashSecret,
          'password_reset',
          reference.challengeId,
          input.otp,
        ),
        Date.now(),
        AUTH_POLICY.otpMaxAttempts,
        input.eligibleUserId ?? '',
        AUTH_POLICY.resetGrantAgeSeconds,
        Date.now() + AUTH_POLICY.resetGrantAgeSeconds * 1000,
      ],
    );
    return status === 'VERIFIED'
      ? { status: 'verified', resetGrant, expiresIn: AUTH_POLICY.resetGrantAgeSeconds }
      : verificationFailure(status, detail);
  }

  async consumeGrant(grant: string): Promise<{ userId: string } | null> {
    const [status, detail] = await runChallengeScript(
      this.redis,
      CONSUME_RESET_GRANT_SCRIPT,
      [`${this.prefix}grant:${digest(grant)}`],
      [Date.now()],
    );
    return status === 'CONSUMED' ? { userId: detail } : null;
  }

  async isCurrent(job: AuthNotificationJobData): Promise<boolean> {
    const [status] = await runChallengeScript(
      this.redis,
      CURRENT_CHALLENGE_SCRIPT,
      [`${this.prefix}challenge:${job.challengeId}`, `${this.prefix}current:${digest(job.email)}`],
      [job.challengeId, job.purpose, job.userId, job.expiresAt, Date.now()],
    );
    return status === 'CURRENT';
  }
}
