import { readFile, stat } from 'node:fs/promises';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import { parseEnv } from 'node:util';
import { mongo } from 'mongoose';
import Redis from 'ioredis';

export type LocalProfile = 'demo' | 'test';

export interface LocalProfileTarget {
  readonly profile: LocalProfile;
  readonly database: string;
  readonly replicaSet: string;
  readonly mongoPort: number;
  readonly mongoService: string;
  readonly redisPort: number;
  readonly redisDbFilename: string;
  readonly smtpPort: number;
  readonly inboxPort: number;
}

export const LOCAL_TARGETS: Readonly<Record<LocalProfile, LocalProfileTarget>> =
  {
    demo: {
      profile: 'demo',
      database: 'omnidine_demo',
      replicaSet: 'omnidine-demo',
      mongoPort: 27117,
      mongoService: 'mongo-demo',
      redisPort: 16379,
      redisDbFilename: 'omnidine-demo.rdb',
      smtpPort: 11025,
      inboxPort: 18025,
    },
    test: {
      profile: 'test',
      database: 'omnidine_test',
      replicaSet: 'omnidine-test',
      mongoPort: 27118,
      mongoService: 'mongo-test',
      redisPort: 16380,
      redisDbFilename: 'omnidine-test.rdb',
      smtpPort: 11026,
      inboxPort: 18026,
    },
  };

export interface LocalCommandOptions {
  readonly profile: LocalProfile;
  readonly envFile: string;
  readonly confirm?: string;
}

export interface LocalEnvironment {
  readonly profile: LocalProfile;
  readonly target: LocalProfileTarget;
  readonly envFile: string;
  readonly values: Readonly<Record<string, string>>;
  readonly mongoUri: string;
  readonly redis: {
    readonly host: string;
    readonly port: number;
    readonly db: 0;
  };
  readonly smtp: { readonly host: string; readonly port: number };
  readonly inboxUrl: string;
}

export function parseLocalArguments(
  argv: readonly string[],
  allowConfirm = false,
): LocalCommandOptions {
  const flags = new Map<string, string>();
  const allowed = new Set([
    '--profile',
    '--env-file',
    ...(allowConfirm ? ['--confirm'] : []),
  ]);
  for (let index = 0; index < argv.length; index += 2) {
    const flag = argv[index];
    const value = argv[index + 1];
    if (
      !allowed.has(flag) ||
      flags.has(flag) ||
      !value ||
      value.startsWith('--')
    ) {
      throw new Error(
        'Use unique --profile demo|test --env-file <absolute path> flags.',
      );
    }
    flags.set(flag, value);
  }
  const profile = flags.get('--profile');
  const envFile = flags.get('--env-file');
  if ((profile !== 'demo' && profile !== 'test') || !envFile) {
    throw new Error(
      'An explicit --profile demo|test and --env-file are required.',
    );
  }
  const confirm = flags.get('--confirm');
  return { profile, envFile, ...(confirm === undefined ? {} : { confirm }) };
}

function requireValue(
  values: Readonly<Record<string, string>>,
  key: string,
): string {
  const value = values[key];
  if (!value)
    throw new Error(`${key} must be set in the explicit environment file.`);
  return value;
}

function assertLoopback(host: string): void {
  if (host !== '127.0.0.1' && host !== 'localhost') {
    throw new Error('Local dependency hosts must be 127.0.0.1 or localhost.');
  }
}

function assertPort(value: string, expected: number, key: string): void {
  if (value !== String(expected))
    throw new Error(`${key} must match the selected local profile.`);
}

export function validateLocalEnvironment(
  options: LocalCommandOptions,
  values: Readonly<Record<string, string>>,
): LocalEnvironment {
  const target = LOCAL_TARGETS[options.profile];
  if (!target)
    throw new Error('Only demo and test local profiles are allowed.');
  if (!isAbsolute(options.envFile))
    throw new Error('--env-file must be an absolute path.');
  const fromRepository = relative(
    resolve(__dirname, '..'),
    resolve(options.envFile),
  );
  if (
    fromRepository === '' ||
    (fromRepository !== '..' &&
      !fromRepository.startsWith(`..${sep}`) &&
      !isAbsolute(fromRepository))
  ) {
    throw new Error(
      'Keep local environment files outside the repository in Codex storage.',
    );
  }
  if (values.OMNIDINE_PROFILE !== options.profile) {
    throw new Error('OMNIDINE_PROFILE must match --profile.');
  }
  const nodeEnv = options.profile === 'test' ? 'test' : 'development';
  if (values.NODE_ENV !== nodeEnv) {
    throw new Error(
      `NODE_ENV must be ${nodeEnv} for this profile; production is forbidden.`,
    );
  }

  const mongoUri = requireValue(values, 'MONGO_URI');
  const mongoUrl = new URL(mongoUri);
  assertLoopback(mongoUrl.hostname);
  assertPort(mongoUrl.port, target.mongoPort, 'MONGO_URI port');
  const queryKeys = [...mongoUrl.searchParams.keys()];
  if (
    mongoUrl.protocol !== 'mongodb:' ||
    mongoUrl.username ||
    mongoUrl.password ||
    mongoUrl.hash ||
    mongoUrl.pathname !== `/${target.database}` ||
    queryKeys.length !== 2 ||
    new Set(queryKeys).size !== 2 ||
    mongoUrl.searchParams.get('replicaSet') !== target.replicaSet ||
    mongoUrl.searchParams.get('directConnection') !== 'true'
  ) {
    throw new Error(
      'MONGO_URI must target the exact local database and replica set with directConnection=true.',
    );
  }

  const redisHost = requireValue(values, 'REDIS_HOST');
  assertLoopback(redisHost);
  assertPort(
    requireValue(values, 'REDIS_PORT'),
    target.redisPort,
    'REDIS_PORT',
  );
  if (values.REDIS_DB !== '0')
    throw new Error('REDIS_DB must be 0 on its dedicated instance.');
  const smtpHost = requireValue(values, 'SMTP_HOST');
  assertLoopback(smtpHost);
  assertPort(requireValue(values, 'SMTP_PORT'), target.smtpPort, 'SMTP_PORT');
  const inbox = new URL(requireValue(values, 'MAIL_INBOX_URL'));
  assertLoopback(inbox.hostname);
  assertPort(inbox.port, target.inboxPort, 'MAIL_INBOX_URL port');
  if (
    inbox.protocol !== 'http:' ||
    inbox.username ||
    inbox.password ||
    inbox.search ||
    inbox.hash ||
    inbox.pathname !== '/'
  ) {
    throw new Error(
      'MAIL_INBOX_URL must be the selected local Mailpit root URL.',
    );
  }
  return {
    profile: options.profile,
    target,
    envFile: resolve(options.envFile),
    values,
    mongoUri,
    redis: { host: redisHost, port: target.redisPort, db: 0 },
    smtp: { host: smtpHost, port: target.smtpPort },
    inboxUrl: inbox.origin,
  };
}

export async function loadLocalEnvironment(
  options: LocalCommandOptions,
): Promise<LocalEnvironment> {
  if (!isAbsolute(options.envFile))
    throw new Error('--env-file must be an absolute path.');
  const metadata = await stat(options.envFile);
  if (!metadata.isFile() || metadata.size > 65536) {
    throw new Error(
      'The explicit environment file must be a regular file smaller than 64 KiB.',
    );
  }
  const parsed = parseEnv(await readFile(options.envFile, 'utf8'));
  const values: Record<string, string> = {};
  for (const [key, value] of Object.entries(parsed)) {
    if (value !== undefined) values[key] = value;
  }
  return validateLocalEnvironment(options, values);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export async function assertMongoPrimary(
  client: mongo.MongoClient,
  environment: LocalEnvironment,
): Promise<void> {
  const hello: unknown = await client.db('admin').command({ hello: 1 });
  if (
    !isRecord(hello) ||
    hello.setName !== environment.target.replicaSet ||
    hello.isWritablePrimary !== true ||
    hello.me !== `${environment.target.mongoService}:27017`
  ) {
    throw new Error(
      'Mongo must be PRIMARY in the exact local replica set before this operation.',
    );
  }
}

export function createMongoClient(
  environment: LocalEnvironment,
): mongo.MongoClient {
  return new mongo.MongoClient(environment.mongoUri, {
    serverSelectionTimeoutMS: 5000,
    connectTimeoutMS: 5000,
    socketTimeoutMS: 10000,
  });
}

export function createRedisClient(environment: LocalEnvironment): Redis {
  return new Redis({
    ...environment.redis,
    lazyConnect: true,
    connectTimeout: 5000,
    commandTimeout: 5000,
    retryStrategy: () => null,
    maxRetriesPerRequest: 0,
  });
}

export async function assertRedisInstance(
  redis: Redis,
  environment: LocalEnvironment,
): Promise<void> {
  const filename = await redis.config('GET', 'dbfilename');
  const databases = await redis.config('GET', 'databases');
  if (
    !Array.isArray(filename) ||
    filename[1] !== environment.target.redisDbFilename ||
    !Array.isArray(databases) ||
    databases[1] !== '1'
  ) {
    throw new Error(
      'Redis identity does not match the dedicated local profile instance.',
    );
  }
}

export function reportCommandFailure(error: unknown): void {
  console.error(
    error instanceof Error
      ? error.message
      : 'Local environment command failed.',
  );
  process.exitCode = 1;
}
