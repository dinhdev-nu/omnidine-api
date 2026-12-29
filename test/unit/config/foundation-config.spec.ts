import { parseAccessTtlSeconds } from 'src/config/auth.config';
import { validate } from 'src/config/env.validation';

function environment(): Record<string, unknown> {
  return {
    NODE_ENV: 'test',
    MONGO_URI: 'mongodb://127.0.0.1:27118/omnidine_test?replicaSet=omnidine-test',
    JWT_ACCESS_SECRET: 'unit-access-secret',
    JWT_REFRESH_SECRET: 'unit-refresh-secret',
    OTP_HASH_SECRET: 'unit-otp-secret',
    CORS_ORIGIN: 'http://localhost:4028',
  };
}

describe('foundation environment boundary', () => {
  it('loads operational defaults without credentials for disabled external providers', () => {
    const parsed = validate(environment());
    expect(parsed).toMatchObject({
      PORT: 3000,
      TRUST_PROXY: 'false',
      SHUTDOWN_TIMEOUT_MS: 10_000,
      EMAIL_TRANSPORT: 'inbox',
      SMTP_PORT: 1025,
      UPLOAD_ENABLED: 'false',
      JWT_ACCESS_TTL: '15m',
      THROTTLE_PUBLIC_ORDER_TTL: 60_000,
      THROTTLE_PUBLIC_ORDER_LIMIT: 120,
      THROTTLE_PRIVATE_MUTATION_TTL: 60_000,
      THROTTLE_PRIVATE_MUTATION_LIMIT: 120,
    });
  });

  it.each([
    ['1000ms', 1],
    ['1999ms', 1],
    ['30s', 30],
    ['15m', 900],
    ['900000ms', 900],
  ])('converts JWT_ACCESS_TTL %s into whole seconds', (ttl, seconds) => {
    expect(parseAccessTtlSeconds(ttl)).toBe(seconds);
  });

  it.each([
    ['PORT', '3000junk'],
    ['REDIS_DB', '-1'],
    ['THROTTLE_LIMIT', '0'],
    ['THROTTLE_PUBLIC_ORDER_LIMIT', '0'],
    ['THROTTLE_PUBLIC_ORDER_TTL', '-1'],
    ['THROTTLE_PRIVATE_MUTATION_LIMIT', '0'],
    ['THROTTLE_PRIVATE_MUTATION_TTL', '-1'],
    ['TRUST_PROXY', 'true'],
    ['TRUST_PROXY', '127.0.0.1/99'],
    ['JWT_ACCESS_TTL', '16m'],
    ['JWT_ACCESS_TTL', '0s'],
    ['JWT_ACCESS_TTL', '999ms'],
    ['JWT_ACCESS_TTL', '900001ms'],
    ['JWT_ACCESS_TTL', '1h'],
    ['JWT_ACCESS_TTL', '60'],
    ['CORS_ORIGIN', '*'],
    ['CORS_ORIGIN', 'https://example.test/private'],
    ['COOKIE_SECURE', 'yes'],
    ['PUBLIC_AUTH_PREFIX', '//attacker.test/auths'],
    ['SHUTDOWN_TIMEOUT_MS', 'Infinity'],
    ['MONGO_URI', 'mongodb://localhost:27017/standalone'],
  ])('rejects invalid %s without exposing its value', (key, value) => {
    expect(() => validate({ ...environment(), [key]: value })).toThrow(key);
  });

  it('accepts explicit trusted proxy networks and requires secure SameSite=None', () => {
    expect(validate({ ...environment(), TRUST_PROXY: '127.0.0.1,10.0.0.0/8' }).TRUST_PROXY).toBe(
      '127.0.0.1,10.0.0.0/8',
    );
    expect(() => validate({ ...environment(), COOKIE_SAME_SITE: 'none' })).toThrow('COOKIE_SECURE');
    expect(
      validate({
        ...environment(),
        COOKIE_SAME_SITE: 'none',
        COOKIE_SECURE: 'true',
      }).COOKIE_SECURE,
    ).toBe('true');
  });

  it('requires a dedicated OTP hash secret and reports keys without credential values', () => {
    const invalid = {
      ...environment(),
      OTP_HASH_SECRET: '',
      SENDGRID_API_KEY: 'never-print-this-value',
      LOG_LEVEL: 'invalid',
    };
    try {
      validate(invalid);
      throw new Error('Expected invalid environment');
    } catch (error: unknown) {
      expect(error).toBeInstanceOf(Error);
      if (!(error instanceof Error)) throw error;
      expect(error.message).toContain('OTP_HASH_SECRET');
      expect(error.message).not.toContain('never-print-this-value');
      expect(error.message).not.toContain('unit-access-secret');
    }
  });
});
