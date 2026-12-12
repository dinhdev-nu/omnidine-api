import { randomBytes } from 'node:crypto';
import { lstat, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { parseEnv } from 'node:util';
import { LOCAL_TARGETS, reportCommandFailure } from './local-environment';
import type { LocalProfile } from './local-environment';

function profileContent(template: string, profile: LocalProfile): string {
  const target = LOCAL_TARGETS[profile];
  const values = {
    ...parseEnv(template),
    OMNIDINE_PROFILE: profile,
    NODE_ENV: profile === 'test' ? 'test' : 'development',
    PORT: profile === 'test' ? '3002' : '3000',
    MONGO_URI: `mongodb://127.0.0.1:${target.mongoPort}/${target.database}?replicaSet=${target.replicaSet}&directConnection=true`,
    REDIS_PORT: String(target.redisPort),
    SMTP_PORT: String(target.smtpPort),
    MAIL_INBOX_URL: `http://127.0.0.1:${target.inboxPort}`,
    JWT_ACCESS_SECRET: randomBytes(48).toString('base64url'),
    JWT_REFRESH_SECRET: randomBytes(48).toString('base64url'),
    OTP_HASH_SECRET: randomBytes(48).toString('base64url'),
  };
  return Object.entries(values)
    .map(([key, value]) => `${key}=${value}\n`)
    .join('');
}

export async function setupEnvironment(directory: string): Promise<void> {
  const template = await readFile(join(directory, '.env.example'), 'utf8');
  for (const profile of ['demo', 'test'] as const) {
    const name = LOCAL_TARGETS[profile].envFile;
    const path = join(directory, name);
    try {
      await writeFile(path, profileContent(template, profile), { flag: 'wx', mode: 0o600 });
    } catch (error: unknown) {
      if (
        typeof error !== 'object' ||
        error === null ||
        !('code' in error) ||
        error.code !== 'EEXIST'
      )
        throw error;
      if (!(await lstat(path)).isFile()) throw new Error(`${name} must be a regular file.`);
    }
  }
}

async function main(): Promise<void> {
  if (process.argv.length > 2) throw new Error('Run pnpm env:setup without arguments.');
  await setupEnvironment(resolve(__dirname, '..'));
  console.log('Local .env and .env.test are in place. Existing files were preserved.');
}

if (require.main === module) void main().catch(reportCommandFailure);
