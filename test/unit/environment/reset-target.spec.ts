import { parseLocalArguments, validateLocalEnvironment } from '../../../scripts/local-environment';
import { assertResetConfirmation } from '../../../scripts/reset-demo';

function testValues(): Record<string, string> {
  return {
    OMNIDINE_PROFILE: 'test',
    NODE_ENV: 'test',
    EMAIL_TRANSPORT: 'inbox',
    UPLOAD_ENABLED: 'false',
    MONGO_URI:
      'mongodb://127.0.0.1:27118/omnidine_test?replicaSet=omnidine-test&directConnection=true',
    REDIS_HOST: '127.0.0.1',
    REDIS_PORT: '16380',
    REDIS_DB: '0',
    SMTP_HOST: '127.0.0.1',
    SMTP_PORT: '11026',
    MAIL_INBOX_URL: 'http://127.0.0.1:18026',
  };
}

describe('local reset target boundaries', () => {
  it('selects demo by default and only targets tests when requested', () => {
    expect(parseLocalArguments([])).toEqual({ profile: 'demo' });
    expect(parseLocalArguments(['--test'])).toEqual({ profile: 'test' });
    expect(parseLocalArguments(['--test', '--confirm', 'omnidine_test'], true)).toEqual({
      profile: 'test',
      confirm: 'omnidine_test',
    });
    expect(() => parseLocalArguments(['--confirm', 'omnidine_demo'])).toThrow();
  });

  it.each([
    { argv: ['--profile', 'production'] },
    { argv: ['--test', '--test'] },
    { argv: ['--test', '--env-file', '.env'] },
    { argv: ['--test', '--confirm'] },
    { argv: ['--confirm', 'omnidine_demo', '--confirm', 'omnidine_test'] },
  ])('rejects missing, duplicate, unknown or unsupported arguments: %j', ({ argv }) => {
    expect(() => parseLocalArguments(argv, true)).toThrow();
  });

  it.each([
    ['NODE_ENV', 'production'],
    ['OMNIDINE_PROFILE', 'demo'],
    ['EMAIL_TRANSPORT', 'sendgrid'],
    ['UPLOAD_ENABLED', 'true'],
    [
      'MONGO_URI',
      'mongodb://remote.example:27118/omnidine_test?replicaSet=omnidine-test&directConnection=true',
    ],
    [
      'MONGO_URI',
      'mongodb://127.0.0.1:27117/omnidine_demo?replicaSet=omnidine-demo&directConnection=true',
    ],
    [
      'MONGO_URI',
      'mongodb://127.0.0.1:27118/production?replicaSet=omnidine-test&directConnection=true',
    ],
    ['MONGO_URI', 'mongodb://127.0.0.1:27118/omnidine_test?replicaSet=other&directConnection=true'],
    [
      'MONGO_URI',
      'mongodb://127.0.0.1:27118/omnidine_test?replicaSet=omnidine-test&directConnection=true&replicaSet=other',
    ],
    ['REDIS_HOST', 'redis.example'],
    ['REDIS_PORT', '6379'],
    ['REDIS_DB', '1'],
    ['SMTP_HOST', 'smtp.example'],
    ['MAIL_INBOX_URL', 'http://127.0.0.1:18025'],
  ])('rejects a target escape through %s=%s', (key, value) => {
    expect(() => validateLocalEnvironment('test', { ...testValues(), [key]: value })).toThrow();
  });

  it('rejects reset until the exact selected database has been confirmed', () => {
    const environment = validateLocalEnvironment('test', testValues());
    expect(() => assertResetConfirmation(environment)).toThrow();
    expect(() => assertResetConfirmation(environment, 'omnidine_demo')).toThrow();
    expect(() => assertResetConfirmation(environment, 'omnidine_test')).not.toThrow();
  });

  it('refuses a test file used as the local database', () => {
    expect(() => validateLocalEnvironment('demo', testValues())).toThrow('OMNIDINE_PROFILE');
  });
});
