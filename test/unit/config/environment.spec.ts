import 'reflect-metadata';
import { EmailTransportKind } from 'src/config/email.config';
import { validate } from 'src/config/env.validation';

function baseEnvironment(): Record<string, unknown> {
  return {
    NODE_ENV: 'test',
    HOST: '127.0.0.1',
    PORT: '3001',
    THROTTLE_TTL: '60000',
    THROTTLE_LIMIT: '1200',
    THROTTLE_BLOCK_DURATION: '0',
    THROTTLE_DEFAULT_TTL: '60000',
    THROTTLE_DEFAULT_LIMIT: '100',
    THROTTLE_DEFAULT_BLOCK_DURATION: '0',
    CORS_ORIGIN: 'http://localhost:4028',
    CORS_METHODS: 'GET,POST,PATCH,DELETE',
    CORS_ALLOWED_HEADERS: 'Content-Type,Authorization,X-Requested-With',
    CORS_CREDENTIALS: 'true',
    JWT_ACCESS_SECRET: 'unit-access-secret',
    OTP_HASH_SECRET: 'unit-otp-hash-secret',
    JWT_ACCESS_TTL: '15m',
    JWT_REFRESH_SECRET: 'unit-refresh-secret',
    JWT_REFRESH_TTL: '7d',
    LOG_LEVEL: 'error',
    LOG_DIR: 'unused-unit-log-path',
    LOG_FILE_NAME: 'unit',
    LOG_MAX_SIZE_MB: '5',
    LOG_MAX_FILES_DAYS: '1',
    REDIS_HOST: '127.0.0.1',
    REDIS_PORT: '6379',
    REDIS_DB: '15',
    MONGO_URI: 'mongodb://127.0.0.1:27018/omnidine_test?replicaSet=rs0',
    CLIENT_URL: 'http://localhost:4028',
  };
}

describe('B1 conditional environment configuration', () => {
  it('uses local inbox and disabled upload without external credentials', () => {
    const result = validate(baseEnvironment());
    expect(result.EMAIL_TRANSPORT).toBe(EmailTransportKind.INBOX);
    expect(result.SMTP_HOST).toBe('127.0.0.1');
    expect(result.SMTP_PORT).toBe(1025);
    expect(result.UPLOAD_ENABLED).toBe('false');
  });

  it('requires SendGrid credentials only when that transport is selected', () => {
    const env = { ...baseEnvironment(), EMAIL_TRANSPORT: 'sendgrid' };
    expect(() => validate(env)).toThrow('SENDGRID_API_KEY');
    expect(() =>
      validate({
        ...env,
        SENDGRID_SENDER: 'sender@omnidine.test',
        SENDGRID_API_KEY: 'unit-provider-key',
      }),
    ).not.toThrow();
  });

  it('rejects remote SMTP hosts and unknown transports in inbox mode', () => {
    expect(() => validate({ ...baseEnvironment(), SMTP_HOST: 'smtp.example.com' })).toThrow(
      'SMTP_HOST',
    );
    expect(() => validate({ ...baseEnvironment(), EMAIL_TRANSPORT: 'smtp' })).toThrow(
      'EMAIL_TRANSPORT',
    );
  });

  it('requires storage credentials and destination only when upload is enabled', () => {
    const env = { ...baseEnvironment(), UPLOAD_ENABLED: 'true' };
    expect(() => validate(env)).toThrow('CLOUDINARY_API_SECRET');
    expect(() =>
      validate({
        ...env,
        UPLOAD_DESTINATION: 'unused-unit-upload-path',
        CLOUDINARY_CLOUD_NAME: 'unit-cloud',
        CLOUDINARY_API_KEY: 'unit-key',
        CLOUDINARY_API_SECRET: 'unit-secret',
      }),
    ).not.toThrow();
  });

  it('rejects invalid upload flags and does not print credential values in errors', () => {
    expect(() => validate({ ...baseEnvironment(), UPLOAD_ENABLED: 'yes' })).toThrow(
      'UPLOAD_ENABLED',
    );
    try {
      validate({ ...baseEnvironment(), LOG_LEVEL: 'invalid' });
      throw new Error('Expected validation failure');
    } catch (error) {
      expect(error).toBeInstanceOf(Error);
      if (!(error instanceof Error)) throw error;
      expect(error.message).toContain('LOG_LEVEL');
      expect(error.message).not.toContain('unit-access-secret');
      expect(error.message).not.toContain('unit-refresh-secret');
    }
  });
});
