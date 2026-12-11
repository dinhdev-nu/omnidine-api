import { randomBytes } from 'node:crypto';
import { stat, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { externalEnvironmentDirectory } from './environment-storage';
import { LOCAL_TARGETS, reportCommandFailure } from './local-environment';
import type { LocalProfile } from './local-environment';

function serializeValue(value: string): string {
  if (/[\r\n"\\]/u.test(value))
    throw new Error(
      'Environment paths cannot contain quotes, backslashes or newlines.',
    );
  return `"${value}"`;
}

function profileValues(
  profile: LocalProfile,
  directory: string,
): Record<string, string> {
  const target = LOCAL_TARGETS[profile];
  const runtime = join(directory, 'runtime', profile).replaceAll('\\', '/');
  return {
    OMNIDINE_PROFILE: profile,
    NODE_ENV: profile === 'test' ? 'test' : 'development',
    HOST: '127.0.0.1',
    PORT: profile === 'test' ? '3002' : '3000',
    MONGO_URI: `mongodb://127.0.0.1:${target.mongoPort}/${target.database}?replicaSet=${target.replicaSet}&directConnection=true`,
    REDIS_HOST: '127.0.0.1',
    REDIS_PORT: String(target.redisPort),
    REDIS_DB: '0',
    JWT_ACCESS_SECRET: randomBytes(48).toString('base64url'),
    JWT_REFRESH_SECRET: randomBytes(48).toString('base64url'),
    JWT_ISSUER: 'omnidine-local',
    JWT_ACCESS_TTL: '15m',
    JWT_REFRESH_TTL: '7d',
    OTP_HASH_SECRET: randomBytes(48).toString('base64url'),
    CORS_ORIGIN: 'http://localhost:4028,http://127.0.0.1:4028',
    CORS_METHODS: 'GET,HEAD,PUT,PATCH,POST,DELETE',
    CORS_ALLOWED_HEADERS:
      'Content-Type,Accept,Authorization,X-Requested-With,X-Correlation-ID',
    CORS_CREDENTIALS: 'true',
    CLIENT_URL: 'http://localhost:4028',
    EMAIL_TRANSPORT: 'inbox',
    EMAIL_FROM: 'no-reply@omnidine.test',
    SMTP_HOST: '127.0.0.1',
    SMTP_PORT: String(target.smtpPort),
    MAIL_INBOX_URL: `http://127.0.0.1:${target.inboxPort}`,
    UPLOAD_ENABLED: 'false',
    UPLOAD_DESTINATION: `${runtime}/uploads`,
    UPLOAD_MAX_FILE_SIZE: '5242880',
    UPLOAD_ALLOWED_MIME_TYPES: 'image/jpeg,image/png,image/webp',
    THROTTLE_TTL: '60000',
    THROTTLE_LIMIT: '1200',
    THROTTLE_BLOCK_DURATION: '0',
    THROTTLE_DEFAULT_TTL: '60000',
    THROTTLE_DEFAULT_LIMIT: '1200',
    THROTTLE_DEFAULT_BLOCK_DURATION: '0',
    LOG_LEVEL: 'info',
    LOG_DIR: `${runtime}/logs`,
    LOG_FILE_NAME: 'app',
    LOG_MAX_SIZE_MB: '5',
    LOG_MAX_FILES_DAYS: '7',
    OMNIDINE_OUTPUT_DIR: runtime,
  };
}

export async function setupEnvironment(argv: readonly string[]): Promise<void> {
  const defaultDirectory = join(
    process.env.CODEX_HOME ?? join(homedir(), '.codex'),
    'environments',
    'omnidine',
  );
  if (argv.length !== 0 && (argv.length !== 2 || argv[0] !== '--output-dir')) {
    throw new Error(
      'Use --output-dir <absolute Codex directory>, or omit it for the Codex default.',
    );
  }
  const directory = argv[1] ?? defaultDirectory;
  if (!isAbsolute(directory))
    throw new Error(
      '--output-dir must be an absolute path outside the repository.',
    );
  const actualDirectory = await externalEnvironmentDirectory(directory);

  // Refuse rotation on repeated setup: existing profiles keep their sessions and keys.
  for (const profile of ['demo', 'test'] as const) {
    const file = join(actualDirectory, `${profile}.env`);
    try {
      await stat(file);
      throw new Error(
        `${file} already exists; setup never overwrites local credentials.`,
      );
    } catch (error: unknown) {
      if (
        typeof error !== 'object' ||
        error === null ||
        !('code' in error) ||
        error.code !== 'ENOENT'
      )
        throw error;
    }
  }
  for (const profile of ['demo', 'test'] as const) {
    const values = profileValues(profile, actualDirectory);
    await externalEnvironmentDirectory(values.LOG_DIR);
    await externalEnvironmentDirectory(values.UPLOAD_DESTINATION);
    const content = Object.entries(values)
      .map(([key, value]) => `${key}=${serializeValue(value)}`)
      .join('\n');
    const file = join(actualDirectory, `${profile}.env`);
    await writeFile(
      file,
      `# Generated local ${profile} profile. Keep private.\n${content}\n`,
      { flag: 'wx', mode: 0o600 },
    );
    console.log(`Created ${profile} environment: ${file}`);
  }
}

if (require.main === module)
  void setupEnvironment(process.argv.slice(2)).catch(reportCommandFailure);
