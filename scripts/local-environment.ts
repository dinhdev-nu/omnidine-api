import { lstatSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseEnv } from 'node:util';
import { mongo } from 'mongoose';
import Redis from 'ioredis';

export type LocalProfile = 'demo' | 'test';

interface LocalProfileTarget {
  readonly envFile: '.env' | '.env.test';
  readonly database: string;
  readonly replicaSet: string;
  readonly mongoPort: number;
  readonly mongoService: string;
  readonly redisPort: number;
  readonly redisDbFilename: string;
  readonly smtpPort: number;
  readonly inboxPort: number;
}

export const LOCAL_TARGETS: Readonly<Record<LocalProfile, LocalProfileTarget>> = {
  demo: {
    envFile: '.env',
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
    envFile: '.env.test',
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
  readonly confirm?: string;
}

export interface LocalEnvironment {
  readonly profile: LocalProfile;
  readonly target: LocalProfileTarget;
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
  const profile = argv[0] === '--test' ? 'test' : 'demo';
  const args = profile === 'test' ? argv.slice(1) : argv;
  if (args.length === 0) return { profile };
  if (allowConfirm && args.length === 2 && args[0] === '--confirm' && args[1])
    return { profile, confirm: args[1] };
  throw new Error('Use --test to target .env.test. Only reset accepts --confirm <database>.');
}

function requireValue(values: Readonly<Record<string, string>>, key: string): string {
  const value = values[key];
  if (!value) throw new Error(`${key} must be set in the local environment file.`);
  return value;
}

function assertLoopback(host: string): void {
  if (host !== '127.0.0.1' && host !== 'localhost') {
    throw new Error('Local dependency hosts must be 127.0.0.1 or localhost.');
  }
}

function assertPort(value: string, expected: number, key: string): void {
  if (value !== String(expected)) throw new Error(`${key} must match the selected local profile.`);
}

export function validateLocalEnvironment(
  profile: LocalProfile,
  values: Readonly<Record<string, string>>,
): LocalEnvironment {
  const target = LOCAL_TARGETS[profile];
  if (values.OMNIDINE_PROFILE !== profile) {
    throw new Error(`OMNIDINE_PROFILE must be ${profile} in ${target.envFile}.`);
  }
  const nodeEnv = profile === 'test' ? 'test' : 'development';
  if (values.NODE_ENV !== nodeEnv) {
    throw new Error(`NODE_ENV must be ${nodeEnv} in ${target.envFile}.`);
  }
  if (
    profile === 'test' &&
    (values.EMAIL_TRANSPORT !== 'inbox' || values.UPLOAD_ENABLED !== 'false')
  )
    throw new Error('Tests require EMAIL_TRANSPORT=inbox and UPLOAD_ENABLED=false.');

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
  assertPort(requireValue(values, 'REDIS_PORT'), target.redisPort, 'REDIS_PORT');
  if (values.REDIS_DB !== '0') throw new Error('REDIS_DB must be 0 on its dedicated instance.');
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
    throw new Error('MAIL_INBOX_URL must be the selected local Mailpit root URL.');
  }
  return {
    profile,
    target,
    values,
    mongoUri,
    redis: { host: redisHost, port: target.redisPort, db: 0 },
    smtp: { host: smtpHost, port: target.smtpPort },
    inboxUrl: inbox.origin,
  };
}

export function loadLocalEnvironment(profile: LocalProfile): LocalEnvironment {
  const { envFile } = LOCAL_TARGETS[profile];
  const path = resolve(__dirname, '..', envFile);
  const metadata = lstatSync(path, { throwIfNoEntry: false });
  if (!metadata) throw new Error(`Missing ${envFile}. Run pnpm env:setup first.`);
  if (!metadata.isFile() || metadata.size > 65536) {
    throw new Error(`${envFile} must be a regular file up to 64 KiB.`);
  }
  const parsed = parseEnv(readFileSync(path, 'utf8'));
  const values: Record<string, string> = {};
  for (const [key, value] of Object.entries(parsed)) {
    if (value !== undefined) values[key] = value;
  }
  return validateLocalEnvironment(profile, values);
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
    throw new Error('Mongo must be PRIMARY in the exact local replica set before this operation.');
  }
}

export function createMongoClient(environment: LocalEnvironment): mongo.MongoClient {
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
    throw new Error('Redis identity does not match the dedicated local profile instance.');
  }
}

export function reportCommandFailure(error: unknown): void {
  console.error(error instanceof Error ? error.message : 'Local environment command failed.');
  process.exitCode = 1;
}
