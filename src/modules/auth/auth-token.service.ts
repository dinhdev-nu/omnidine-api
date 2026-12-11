import { Injectable } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { createHash, randomUUID } from 'node:crypto';
import { AppConfigService } from 'src/config/config.service';
import { ERROR_CODES } from 'src/infrastructure/http/constants/error-codes';
import { ApiException } from 'src/infrastructure/http/exceptions/api.exception';
import { AUTH_POLICY } from './auth.constants';
import type { AuthTokenClaims } from './types/auth.types';

export function hashRefreshToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

function validClaims(value: unknown, type: 'access' | 'refresh'): value is AuthTokenClaims {
  if (typeof value !== 'object' || value === null) return false;
  return (
    'sub' in value &&
    typeof value.sub === 'string' &&
    /^[a-f\d]{24}$/iu.test(value.sub) &&
    'sid' in value &&
    typeof value.sid === 'string' &&
    /^[a-f\d]{24}$/iu.test(value.sid) &&
    'type' in value &&
    value.type === type &&
    'iat' in value &&
    typeof value.iat === 'number' &&
    Number.isSafeInteger(value.iat) &&
    'exp' in value &&
    typeof value.exp === 'number' &&
    Number.isSafeInteger(value.exp) &&
    value.exp > value.iat &&
    value.iat <= Math.floor(Date.now() / 1000) &&
    (type !== 'refresh' ||
      ('jti' in value && typeof value.jti === 'string' && value.jti.length >= 32))
  );
}

@Injectable()
export class AuthTokenService {
  constructor(
    private readonly jwt: JwtService,
    private readonly config: AppConfigService,
  ) {}

  verify(token: string, type: 'access' | 'refresh'): AuthTokenClaims {
    let payload: unknown;
    try {
      payload = this.jwt.verify<object>(token, {
        secret: type === 'access' ? this.config.jwt.accessSecret : this.config.jwt.refreshSecret,
        issuer: this.config.jwt.issuer,
        algorithms: ['HS256'],
      });
    } catch (error: unknown) {
      const expired =
        type === 'access' && error instanceof Error && error.name === 'TokenExpiredError';
      throw new ApiException(
        401,
        expired ? ERROR_CODES.TOKEN_EXPIRED : ERROR_CODES.INVALID_TOKEN,
        expired ? 'Token has expired.' : 'Invalid authentication token.',
      );
    }
    if (!validClaims(payload, type))
      throw new ApiException(401, ERROR_CODES.INVALID_TOKEN, 'Invalid authentication token.');
    return payload;
  }

  issue(
    userId: string,
    sessionId: string,
    expiresAt: Date,
  ): { accessToken: string; refreshToken: string; accessExpiresIn: number } {
    const now = Math.floor(Date.now() / 1000);
    const expiry = Math.floor(expiresAt.getTime() / 1000);
    const ttl = /^([1-9]\d*)(ms|s|m|h|d)$/u.exec(this.config.jwt.accessTtl);
    const unit = ttl?.[2];
    const multiplier =
      unit === 'ms' ? 0.001 : unit === 's' ? 1 : unit === 'm' ? 60 : unit === 'h' ? 3600 : 86400;
    const configuredAge = ttl
      ? Math.floor(Number(ttl[1]) * multiplier)
      : AUTH_POLICY.accessMaxAgeSeconds;
    const accessExpiresIn = Math.min(configuredAge, AUTH_POLICY.accessMaxAgeSeconds, expiry - now);
    if (accessExpiresIn < 1)
      throw new ApiException(401, ERROR_CODES.UNAUTHORIZED, 'Session has expired.');
    const common = { sub: userId, sid: sessionId, iat: now };
    return {
      accessToken: this.jwt.sign(
        { ...common, type: 'access', exp: now + accessExpiresIn },
        {
          secret: this.config.jwt.accessSecret,
          issuer: this.config.jwt.issuer,
          algorithm: 'HS256',
        },
      ),
      refreshToken: this.jwt.sign(
        { ...common, type: 'refresh', jti: randomUUID(), exp: expiry },
        {
          secret: this.config.jwt.refreshSecret,
          issuer: this.config.jwt.issuer,
          algorithm: 'HS256',
        },
      ),
      accessExpiresIn,
    };
  }
}
