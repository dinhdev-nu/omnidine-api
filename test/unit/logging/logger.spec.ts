import { ConfigService } from '@nestjs/config';
import { AppConfigService } from 'src/config/config.service';
import { AppLoggerService } from 'src/infrastructure/logging/logger.service';

function logger(level = 'debug'): AppLoggerService {
  return new AppLoggerService(
    new AppConfigService(new ConfigService({ log: { level }, app: { nodeEnv: 'production' } })),
  );
}

describe('JSON logging and redaction', () => {
  let output: jest.SpyInstance;
  let records: string[];

  beforeEach(() => {
    records = [];
    output = jest.spyOn(process.stdout, 'write').mockImplementation((chunk: unknown) => {
      if (typeof chunk === 'string') records.push(chunk);
      return true;
    });
  });

  afterEach(() => output.mockRestore());

  function emitted(): string {
    const text = records[0];
    if (typeof text !== 'string') throw new Error('Expected one JSON stdout record');
    return text;
  }

  it('writes JSON to stdout in production and preserves the request correlation ID', () => {
    logger().log('Request completed', {
      correlationId: 'request-123',
      method: 'GET',
      statusCode: 200,
    });
    const event: unknown = JSON.parse(emitted());
    expect(event).toEqual(
      expect.objectContaining({
        level: 'info',
        message: 'Request completed',
        correlationId: 'request-123',
        metadata: {
          correlationId: 'request-123',
          method: 'GET',
          statusCode: 200,
        },
      }),
    );
  });

  it('redacts nested credentials, cookies, OTPs and complete request/job payloads', () => {
    logger().warn('Operation rejected', {
      user: {
        password: 'secret-password',
        refresh_token: 'secret-refresh',
        otp: '453281',
      },
      nested: {
        resetGrant: 'secret-grant',
        apiKey: 'secret-key',
        cookie: 'secret-cookie',
      },
      request: { anyField: 'secret-request' },
      job: { anyField: 'secret-job' },
      body: { anyField: 'secret-body' },
    });
    const text = emitted();
    for (const secret of [
      'secret-password',
      'secret-refresh',
      '453281',
      'secret-grant',
      'secret-key',
      'secret-cookie',
      'secret-request',
      'secret-job',
      'secret-body',
    ]) {
      expect(text).not.toContain(secret);
    }
    expect(text).toContain('[REDACTED]');
  });

  it('omits raw provider errors and redacts token/connection strings in text', () => {
    logger().error('Failed mongodb://user:secret@localhost/db Bearer abc123 password=hidden', {
      error: new Error('Provider echoed secret-provider'),
      path: '/auths/reset?grant=secret-query',
    });
    const text = emitted();
    for (const secret of ['user:secret', 'abc123', 'hidden', 'secret-provider', 'secret-query'])
      expect(text).not.toContain(secret);
    expect(text).toContain('Operation failed');
  });

  it('handles cyclic metadata without throwing and never mutates the caller object', () => {
    const metadata: Record<string, unknown> = { password: 'leave-original' };
    metadata.loop = metadata;
    expect(() => logger().log('Cyclic metadata', metadata)).not.toThrow();
    expect(emitted()).toContain('[CIRCULAR]');
    expect(metadata.password).toBe('leave-original');
  });

  it('honors the configured minimum log level', () => {
    logger('warn').log('Suppressed info');
    expect(output).not.toHaveBeenCalled();
    logger('warn').error('Visible error');
    expect(output).toHaveBeenCalledTimes(1);
  });
});
