import { join } from 'node:path';
import { tmpdir } from 'node:os';
import {
  LocalCommandOptions,
  parseLocalArguments,
  validateLocalEnvironment,
} from '../../../scripts/local-environment';
import { assertResetConfirmation } from '../../../scripts/reset-demo';

const options: LocalCommandOptions = {
  profile: 'test',
  envFile: join(tmpdir(), 'omnidine-codex', 'test.env'),
};

function testValues(): Record<string, string> {
  return {
    OMNIDINE_PROFILE: 'test',
    NODE_ENV: 'test',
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
  it.each([
    { argv: [] },
    { argv: ['--profile', 'production', '--env-file', options.envFile] },
    {
      argv: [
        '--profile',
        'test',
        '--profile',
        'demo',
        '--env-file',
        options.envFile,
      ],
    },
    { argv: ['--profile', 'test', '--env-file', options.envFile, '--all'] },
    { argv: ['--profile', 'test', '--env-file'] },
  ])(
    'rejects missing, duplicate, unknown or unsupported arguments: %j',
    ({ argv }) => {
      expect(() => parseLocalArguments(argv, true)).toThrow();
    },
  );

  it.each([
    ['NODE_ENV', 'production'],
    ['OMNIDINE_PROFILE', 'demo'],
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
    [
      'MONGO_URI',
      'mongodb://127.0.0.1:27118/omnidine_test?replicaSet=other&directConnection=true',
    ],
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
    expect(() =>
      validateLocalEnvironment(options, { ...testValues(), [key]: value }),
    ).toThrow();
  });

  it('rejects reset until the exact selected database has been confirmed', () => {
    const environment = validateLocalEnvironment(options, testValues());
    expect(() => assertResetConfirmation(environment)).toThrow();
    expect(() =>
      assertResetConfirmation(environment, 'omnidine_demo'),
    ).toThrow();
    expect(() =>
      assertResetConfirmation(environment, 'omnidine_test'),
    ).not.toThrow();
  });

  it('rejects an in-repository path whose first directory happens to start with two dots', () => {
    expect(() =>
      validateLocalEnvironment(
        {
          ...options,
          envFile: join(__dirname, '..', '..', '..', '..something', 'test.env'),
        },
        testValues(),
      ),
    ).toThrow('outside the repository');
  });

  it('accepts an explicit environment file outside the repository, including another Windows drive', () => {
    const envFile =
      process.platform === 'win32'
        ? 'C:\\Users\\ACER\\.codex\\local-environments\\test.env'
        : join(tmpdir(), 'omnidine-codex', 'test.env');
    expect(
      validateLocalEnvironment({ ...options, envFile }, testValues()).envFile,
    ).toBe(envFile);
  });
});
