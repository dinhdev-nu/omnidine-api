import { Injectable } from '@nestjs/common';
import { compare, hash } from 'bcrypt';
import { Types } from 'mongoose';
import { AppConfigService } from 'src/config/config.service';
import { ERROR_CODES } from 'src/infrastructure/http/constants/error-codes';
import { ApiException } from 'src/infrastructure/http/exceptions/api.exception';
import { MongoTransactionService } from 'src/infrastructure/mongo/mongo-transaction.service';
import { ThrottleCounterStore } from 'src/infrastructure/throttling/throttle-counter.store';
import { UserRepository } from 'src/modules/users/persistence/user.repository';
import type { UserRecord } from 'src/modules/users/persistence/user.schema';
import { AUTH_POLICY } from './auth.constants';
import { AuthTokenService, hashRefreshToken } from './auth-token.service';
import { EmailVerificationStore } from './challenges/email-verification.store';
import { PasswordResetStore } from './challenges/password-reset.store';
import { digest } from './challenges/challenge.helpers';
import type { ChallengeVerificationFailure } from './challenges/challenge.helpers';
import type { RegisterDto } from './dto/register.dto';
import type { EmailDto } from './dto/email.dto';
import type { VerifyEmailDto } from './dto/verify-email.dto';
import type { LoginDto } from './dto/login.dto';
import type { ChangePasswordDto } from './dto/change-password.dto';
import type { VerifyResetDto } from './dto/verify-reset.dto';
import type { ResetPasswordDto } from './dto/reset-password.dto';
import { AuthNotificationProducer } from './notifications/auth-notification.producer';
import { UserSessionRepository } from './persistence/user-session.repository';
import type { AuthActor, AuthSessionResult } from './types/auth.types';

const SENT_MESSAGE = 'If the account is eligible, an email will be sent.';

function invalidCredentials(): ApiException {
  return new ApiException(401, ERROR_CODES.INVALID_CREDENTIALS, 'Invalid email or password.');
}

function assertActive(user: UserRecord | null): asserts user is UserRecord {
  if (!user || user.status !== 'active' || !user.email_verified_at) {
    throw new ApiException(
      403,
      ERROR_CODES.ACCOUNT_STATUS,
      'Account is not available for sign in.',
      { reason: 'ACCOUNT_STATUS' },
    );
  }
}

function invalidChallenge(result?: ChallengeVerificationFailure): never {
  throw new ApiException(
    result?.status === 'attempts_exceeded' ? 429 : 400,
    result?.status === 'attempts_exceeded' ? ERROR_CODES.RATE_LIMITED : ERROR_CODES.VALIDATION,
    'The code or recovery token is invalid or expired.',
    { reason: result?.status === 'attempts_exceeded' ? 'ATTEMPTS_EXCEEDED' : 'INVALID_CHALLENGE' },
  );
}

@Injectable()
export class AuthService {
  constructor(
    private readonly users: UserRepository,
    private readonly sessions: UserSessionRepository,
    private readonly transactions: MongoTransactionService,
    private readonly tokens: AuthTokenService,
    private readonly verification: EmailVerificationStore,
    private readonly recovery: PasswordResetStore,
    private readonly notifications: AuthNotificationProducer,
    private readonly counters: ThrottleCounterStore,
    private readonly config: AppConfigService,
  ) {}

  async register(dto: RegisterDto): Promise<{ email: string; verification_required: true }> {
    await this.enforceEmailQuota(dto.email, 'send');
    if (await this.database(() => this.users.findByEmail(dto.email))) {
      throw new ApiException(
        409,
        ERROR_CODES.CONFLICT,
        'An account with this email already exists.',
      );
    }
    const passwordHash = await hash(dto.password, AUTH_POLICY.bcryptCost);
    let user: UserRecord;
    try {
      user = await this.users.createPending({
        email: dto.email,
        passwordHash,
        fullName: dto.full_name,
      });
    } catch (error: unknown) {
      if (typeof error === 'object' && error !== null && 'code' in error && error.code === 11000) {
        throw new ApiException(
          409,
          ERROR_CODES.CONFLICT,
          'An account with this email already exists.',
        );
      }
      throw this.unavailable();
    }
    const challenge = await this.verification.issue({
      email: user.email,
      userId: user._id.toHexString(),
    });
    if (challenge.status === 'cooldown') throw this.cooldown(challenge.retryAfterSeconds);
    if (challenge.notification) await this.notifications.enqueue(challenge.notification);
    return { email: user.email, verification_required: true };
  }

  async verifyEmail(dto: VerifyEmailDto): Promise<{ message: string }> {
    const result = await this.verification.consume(dto);
    if (result.status !== 'verified') invalidChallenge(result);
    const user = await this.database(() =>
      this.users.activatePending(new Types.ObjectId(result.userId), new Date()),
    );
    if (!user) invalidChallenge();
    return { message: 'Email verified. Please sign in.' };
  }

  async resendVerification(dto: EmailDto): Promise<{ message: string }> {
    await this.enforceEmailQuota(dto.email, 'send');
    const user = await this.database(() => this.users.findByEmail(dto.email));
    const challenge = await this.verification.issue({
      email: dto.email,
      userId: user?.status === 'pending' && !user.email_verified_at ? user._id.toHexString() : null,
    });
    if (challenge.status === 'cooldown') throw this.cooldown(challenge.retryAfterSeconds);
    if (challenge.notification) await this.notifications.enqueue(challenge.notification);
    return { message: SENT_MESSAGE };
  }

  async login(dto: LoginDto): Promise<AuthSessionResult> {
    await this.enforceEmailQuota(dto.email, 'login');
    const credential = await this.database(() => this.users.findCredentialsByEmail(dto.email));
    if (!credential || !(await compare(dto.password, credential.password_hash)))
      throw invalidCredentials();
    assertActive(credential);
    const now = new Date();
    const expiresAt = new Date(
      Math.floor(now.getTime() / 1000) * 1000 +
        (dto.remember_me ? AUTH_POLICY.rememberSessionAgeSeconds : AUTH_POLICY.sessionAgeSeconds) *
          1000,
    );
    const id = new Types.ObjectId();
    const pair = this.tokens.issue(credential._id.toHexString(), id.toHexString(), expiresAt);
    const user = await this.database(() =>
      this.transactions.run(async (session) => {
        // Keep the verified hash across driver retries: old credentials cannot create a new session.
        const current = await this.users.touchForLogin(
          credential._id,
          credential.password_hash,
          now,
          session,
        );
        if (!current) throw invalidCredentials();
        await this.sessions.create(
          { id, userId: current._id, tokenHash: hashRefreshToken(pair.refreshToken), expiresAt },
          session,
        );
        return current;
      }),
    );
    return { ...pair, expiresAt, user };
  }

  async authenticate(accessToken: string): Promise<AuthActor> {
    const claims = this.tokens.verify(accessToken, 'access');
    const session = await this.database(() =>
      this.sessions.findActiveById(
        new Types.ObjectId(claims.sid),
        new Types.ObjectId(claims.sub),
        new Date(),
      ),
    );
    if (!session)
      throw new ApiException(401, ERROR_CODES.UNAUTHORIZED, 'Session is invalid or expired.');
    const user = await this.database(() => this.users.findById(session.user_id));
    assertActive(user);
    return {
      userId: user._id.toHexString(),
      sessionId: session._id.toHexString(),
      systemRole: user.system_role,
    };
  }

  async refresh(refreshToken: string | undefined): Promise<AuthSessionResult> {
    if (!refreshToken)
      throw new ApiException(401, ERROR_CODES.UNAUTHORIZED, 'Refresh cookie is required.');
    const claims = this.tokens.verify(refreshToken, 'refresh');
    const id = new Types.ObjectId(claims.sid);
    const userId = new Types.ObjectId(claims.sub);
    const session = await this.database(() => this.sessions.findActiveById(id, userId, new Date()));
    if (!session)
      throw new ApiException(401, ERROR_CODES.UNAUTHORIZED, 'Session is invalid or expired.');
    const user = await this.database(() => this.users.findById(userId));
    assertActive(user);
    const pair = this.tokens.issue(claims.sub, claims.sid, session.expires_at);
    const rotated = await this.database(() =>
      this.sessions.rotate(
        id,
        userId,
        hashRefreshToken(refreshToken),
        hashRefreshToken(pair.refreshToken),
        new Date(),
      ),
    );
    if (!rotated) {
      const stillActive = await this.database(() =>
        this.sessions.findActiveById(id, userId, new Date()),
      );
      if (!stillActive)
        throw new ApiException(401, ERROR_CODES.UNAUTHORIZED, 'Session is invalid or expired.');
      throw new ApiException(409, ERROR_CODES.CONFLICT, 'Another request refreshed this session.', {
        reason: 'REFRESH_CONFLICT',
      });
    }
    return { ...pair, expiresAt: rotated.expires_at, user };
  }

  async logout(refreshToken: string | undefined): Promise<{ message: string }> {
    if (refreshToken) {
      try {
        const claims = this.tokens.verify(refreshToken, 'refresh');
        await this.database(() =>
          this.sessions.revoke(new Types.ObjectId(claims.sid), new Types.ObjectId(claims.sub)),
        );
      } catch (error: unknown) {
        // An invalid/expired cookie still needs clearing; dependency failures must remain visible.
        if (!(error instanceof ApiException) || error.getStatus() !== 401) throw error;
      }
    }
    return { message: 'Signed out.' };
  }

  async changePassword(actor: AuthActor, dto: ChangePasswordDto): Promise<{ message: string }> {
    const userId = new Types.ObjectId(actor.userId);
    const credential = await this.database(() => this.users.findCredentialsById(userId));
    assertActive(credential);
    if (!(await compare(dto.current_password, credential.password_hash)))
      throw invalidCredentials();
    const passwordHash = await hash(dto.new_password, AUTH_POLICY.bcryptCost);
    await this.database(() =>
      this.transactions.run(async (session) => {
        if (
          !(await this.users.changePasswordIfCurrent(
            userId,
            credential.password_hash,
            passwordHash,
            session,
          ))
        ) {
          throw new ApiException(
            409,
            ERROR_CODES.CONFLICT,
            'Credentials changed. Please sign in again.',
            { reason: 'CREDENTIALS_CHANGED' },
          );
        }
        await this.sessions.revokeAll(userId, session);
      }),
    );
    return { message: 'Password changed. Please sign in again.' };
  }

  async forgotPassword(
    dto: EmailDto,
  ): Promise<{ reset_session_token: string; expires_in: number }> {
    await this.enforceEmailQuota(dto.email, 'send');
    const user = await this.database(() => this.users.findByEmail(dto.email));
    const challenge = await this.recovery.issue({
      email: dto.email,
      userId: user && user.status !== 'inactive' ? user._id.toHexString() : null,
    });
    if (challenge.status === 'cooldown') throw this.cooldown(challenge.retryAfterSeconds);
    if (challenge.notification) await this.notifications.enqueue(challenge.notification);
    return { reset_session_token: challenge.sessionToken, expires_in: challenge.expiresIn };
  }

  async verifyReset(dto: VerifyResetDto): Promise<{ reset_grant: string; expires_in: number }> {
    const subject = await this.recovery.getSubject(dto.session_token);
    const subjectId = subject?.userId;
    const user = subjectId
      ? await this.database(() => this.users.findById(new Types.ObjectId(subjectId)))
      : null;
    const result = await this.recovery.verifyAndIssueGrant({
      sessionToken: dto.session_token,
      otp: dto.otp,
      eligibleUserId: user && user.status !== 'inactive' ? user._id.toHexString() : null,
    });
    if (result.status !== 'verified') invalidChallenge(result);
    return { reset_grant: result.resetGrant, expires_in: result.expiresIn };
  }

  async resetPassword(dto: ResetPasswordDto): Promise<{ message: string }> {
    const grant = await this.recovery.consumeGrant(dto.reset_grant);
    if (!grant) invalidChallenge();
    const passwordHash = await hash(dto.new_password, AUTH_POLICY.bcryptCost);
    try {
      await this.transactions.run(async (session) => {
        const userId = new Types.ObjectId(grant.userId);
        if (!(await this.users.resetPasswordIfEligible(userId, passwordHash, session))) {
          throw new ApiException(
            403,
            ERROR_CODES.ACCOUNT_STATUS,
            'Account is not eligible for recovery.',
          );
        }
        await this.sessions.revokeAll(userId, session);
      });
    } catch (error: unknown) {
      if (error instanceof ApiException) throw error;
      throw new ApiException(
        503,
        ERROR_CODES.INTERNAL,
        'Recovery could not finish. Start password recovery again.',
        { reason: 'RECOVERY_RESTART' },
      );
    }
    return { message: 'Password reset. Please sign in again.' };
  }

  private async enforceEmailQuota(email: string, kind: 'send' | 'login'): Promise<void> {
    try {
      const result = await this.counters.increment(
        digest(email),
        kind === 'login' ? AUTH_POLICY.loginEmailWindowMs : AUTH_POLICY.sendWindowMs,
        kind === 'login' ? AUTH_POLICY.loginEmailLimit : AUTH_POLICY.sendEmailLimit,
        0,
        `auth:${this.config.app.nodeEnv}:${kind}:email`,
      );
      if (result.isBlocked) throw this.cooldown(result.timeToExpire);
    } catch (error: unknown) {
      if (error instanceof ApiException) throw error;
      throw this.unavailable();
    }
  }

  private cooldown(retryAfterSeconds: number): ApiException {
    return new ApiException(
      429,
      ERROR_CODES.RATE_LIMITED,
      'Please wait before trying again.',
      { reason: 'RATE_LIMITED' },
      retryAfterSeconds,
    );
  }
  private unavailable(): ApiException {
    return new ApiException(503, ERROR_CODES.INTERNAL, 'Authentication service is unavailable.', {
      reason: 'DEPENDENCY_UNAVAILABLE',
    });
  }
  private async database<T>(operation: () => Promise<T>): Promise<T> {
    try {
      return await operation();
    } catch (error: unknown) {
      if (error instanceof ApiException) throw error;
      throw this.unavailable();
    }
  }
}
