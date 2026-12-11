import { createHash, createHmac, randomBytes, randomInt, randomUUID } from 'node:crypto';
import type { AppConfigService } from 'src/config/config.service';
import { ERROR_CODES } from 'src/infrastructure/http/constants/error-codes';
import { ApiException } from 'src/infrastructure/http/exceptions/api.exception';
import type { RedisService } from 'src/infrastructure/redis/redis.service';
import type {
  AuthNotificationJobData,
  AuthNotificationPurpose,
} from '../notifications/auth-notification-job.types';
import { AUTH_POLICY } from '../auth.constants';

export interface ChallengeIssueInput {
  readonly email: string;
  readonly userId: string | null;
}

export interface ChallengeCooldown {
  readonly status: 'cooldown';
  readonly retryAfterSeconds: number;
}

export type ChallengeVerificationFailure =
  | { readonly status: 'invalid'; readonly remainingAttempts: number }
  | { readonly status: 'attempts_exceeded' }
  | { readonly status: 'expired' };

export interface ResetSessionReference {
  readonly challengeId: string;
  readonly emailDigest: string;
}

export function digest(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

export function hashChallengeOtp(
  secret: string,
  purpose: AuthNotificationPurpose,
  challengeId: string,
  otp: string,
): string {
  return createHmac('sha256', secret)
    .update(JSON.stringify([purpose, challengeId, otp]))
    .digest('hex');
}

export function challengePrefix(
  config: AppConfigService,
  purpose: AuthNotificationPurpose,
): string {
  return `omnidine:${config.app.nodeEnv}:auth:${purpose}:`;
}

export function newOpaqueToken(): string {
  return randomBytes(32).toString('hex');
}

export function createChallenge(
  input: ChallengeIssueInput,
  purpose: AuthNotificationPurpose,
  config: AppConfigService,
  sessionKey?: string,
) {
  const email = input.email.trim().toLowerCase();
  const challengeId = randomUUID();
  const otp = randomInt(0, 1_000_000).toString().padStart(6, '0');
  const now = Date.now();
  const otpExpiresAt = now + AUTH_POLICY.otpAgeSeconds * 1000;
  const ageSeconds =
    purpose === 'password_reset' ? AUTH_POLICY.resetSessionAgeSeconds : AUTH_POLICY.otpAgeSeconds;
  const emailDigest = digest(email);
  const record = {
    challengeId,
    purpose,
    userId: input.userId,
    decoy: input.userId === null,
    emailDigest,
    otpHash: hashChallengeOtp(config.jwt.otpHashSecret, purpose, challengeId, otp),
    attempts: 0,
    otpExpiresAt,
    expiresAt: now + ageSeconds * 1000,
    ...(sessionKey === undefined ? {} : { sessionKey }),
  };
  const notification: AuthNotificationJobData | null =
    input.userId === null
      ? null
      : { purpose, challengeId, userId: input.userId, email, otp, expiresAt: otpExpiresAt };
  return { record, notification, ageSeconds };
}

function isScriptReply(value: unknown): value is [string, string] {
  return (
    Array.isArray(value) &&
    value.length === 2 &&
    value.every((entry: unknown) => typeof entry === 'string')
  );
}

export function challengeUnavailable(): ApiException {
  return new ApiException(503, ERROR_CODES.INTERNAL, 'Authentication service is unavailable.', {
    reason: 'DEPENDENCY_UNAVAILABLE',
  });
}

export async function runChallengeScript(
  redis: RedisService,
  script: string,
  keys: readonly string[],
  arguments_: readonly (string | number)[],
): Promise<[string, string]> {
  try {
    const result: unknown = await redis.client.eval(script, keys.length, ...keys, ...arguments_);
    if (!isScriptReply(result)) throw new Error('Invalid challenge store response.');
    return result;
  } catch {
    throw challengeUnavailable();
  }
}

export function verificationFailure(status: string, detail: string): ChallengeVerificationFailure {
  if (status === 'INVALID') {
    const remainingAttempts = Number(detail);
    if (!Number.isSafeInteger(remainingAttempts) || remainingAttempts < 0) {
      throw challengeUnavailable();
    }
    return { status: 'invalid', remainingAttempts };
  }
  if (status === 'ATTEMPTS_EXCEEDED') return { status: 'attempts_exceeded' };
  if (status === 'EXPIRED') return { status: 'expired' };
  throw challengeUnavailable();
}

export async function readResetReference(
  redis: RedisService,
  key: string,
): Promise<ResetSessionReference | null> {
  try {
    const raw = await redis.client.get(key);
    if (raw === null) return null;
    const value: unknown = JSON.parse(raw);
    if (
      typeof value !== 'object' ||
      value === null ||
      !('challengeId' in value) ||
      typeof value.challengeId !== 'string' ||
      !('emailDigest' in value) ||
      typeof value.emailDigest !== 'string'
    ) {
      throw new Error('Invalid reset session reference.');
    }
    return { challengeId: value.challengeId, emailDigest: value.emailDigest };
  } catch {
    throw challengeUnavailable();
  }
}
