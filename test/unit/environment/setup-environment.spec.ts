import { copyFile, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseEnv } from 'node:util';
import { validate } from 'src/config/env.validation';
import { validateLocalEnvironment } from '../../../scripts/local-environment';
import { setupEnvironment } from '../../../scripts/setup-environment';

describe('local environment setup', () => {
  let directory: string;

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'omnidine-setup-'));
    await copyFile(resolve(__dirname, '../../../.env.example'), join(directory, '.env.example'));
  });

  afterEach(async () => {
    if (directory) await rm(directory, { recursive: true, force: true });
  });

  it('creates valid isolated files with independent secrets and preserves them on rerun', async () => {
    await setupEnvironment(directory);
    const secrets = new Set<string>();
    for (const [file, profile] of [
      ['.env', 'demo'],
      ['.env.test', 'test'],
    ] as const) {
      const path = join(directory, file);
      const initial = await readFile(path, 'utf8');
      const values: Record<string, string> = {};
      for (const [key, value] of Object.entries(parseEnv(initial))) {
        if (value !== undefined) values[key] = value;
      }
      validate(values);
      validateLocalEnvironment(profile, values);
      for (const key of ['JWT_ACCESS_SECRET', 'JWT_REFRESH_SECRET', 'OTP_HASH_SECRET']) {
        expect(/^[\w-]{64}$/u.test(values[key])).toBe(true);
        secrets.add(values[key]);
      }
      await setupEnvironment(directory);
      expect((await readFile(path, 'utf8')) === initial).toBe(true);
    }
    expect(secrets.size).toBe(6);
  });

  it('creates only the missing file and keeps custom settings', async () => {
    const path = join(directory, '.env');
    await writeFile(path, 'CUSTOM=keep\n');
    await setupEnvironment(directory);
    expect(await readFile(path, 'utf8')).toBe('CUSTOM=keep\n');
    const test = parseEnv(await readFile(join(directory, '.env.test'), 'utf8'));
    expect(test.OMNIDINE_PROFILE).toBe('test');
    expect(test.CUSTOM).toBeUndefined();
  });

  it('rejects a link at the target path', async () => {
    const target = join(directory, 'target');
    await mkdir(target);
    await symlink(
      target,
      join(directory, '.env'),
      process.platform === 'win32' ? 'junction' : 'dir',
    );
    await expect(setupEnvironment(directory)).rejects.toThrow();
  });
});
