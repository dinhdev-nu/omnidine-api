import { spawn } from 'node:child_process';
import { isAbsolute, join, resolve } from 'node:path';
import { externalEnvironmentDirectory } from './environment-storage';
import {
  loadLocalEnvironment,
  parseLocalArguments,
  reportCommandFailure,
} from './local-environment';

async function runLocal([mode, ...argv]: readonly string[]): Promise<void> {
  if (!['api', 'environment', 'integration', 'e2e', 'performance'].includes(mode))
    throw new Error('Choose api, environment, integration, e2e or performance.');
  const testEnvironment = mode !== 'api';
  const options = parseLocalArguments(argv);
  if (testEnvironment && options.profile !== 'test')
    throw new Error('Environment tests require the test profile.');
  const environment = await loadLocalEnvironment(options);
  if (
    environment.values.EMAIL_TRANSPORT !== 'inbox' ||
    environment.values.UPLOAD_ENABLED !== 'false'
  ) {
    throw new Error(
      'Local demo/test commands require EMAIL_TRANSPORT=inbox and UPLOAD_ENABLED=false.',
    );
  }
  const outputDirectory = environment.values.OMNIDINE_OUTPUT_DIR;
  if (!outputDirectory || !isAbsolute(outputDirectory))
    throw new Error('OMNIDINE_OUTPUT_DIR must be an absolute directory outside the repository.');
  const actualOutput = await externalEnvironmentDirectory(outputDirectory);
  const uploadDirectory = await externalEnvironmentDirectory(join(actualOutput, 'uploads'));
  const cacheDirectory = await externalEnvironmentDirectory(join(actualOutput, 'jest-cache'));
  const args = testEnvironment
    ? [
        require.resolve('jest/bin/jest'),
        '--config',
        'jest.config.ts',
        '--selectProjects',
        mode === 'environment' ? 'integration' : mode,
        ...(mode === 'environment'
          ? ['--runTestsByPath', 'test/integration/environment.spec.ts']
          : []),
        '--runInBand',
        '--cacheDirectory',
        cacheDirectory,
      ]
    : ['-r', 'ts-node/register', '-r', 'tsconfig-paths/register', 'src/main.ts'];
  const child = spawn(process.execPath, args, {
    cwd: resolve(__dirname, '..'),
    env: {
      ...process.env,
      ...environment.values,
      UPLOAD_DESTINATION: uploadDirectory,
      OMNIDINE_ENV_FILE: environment.envFile,
    },
    stdio: testEnvironment ? 'inherit' : ['inherit', 'inherit', 'inherit', 'ipc'],
    shell: false,
  });
  const forwardSignal = (): void => {
    if (!testEnvironment && process.platform === 'win32' && child.connected) {
      child.send('omnidine.shutdown');
    } else {
      child.kill('SIGTERM');
    }
  };
  process.once('SIGINT', forwardSignal);
  process.once('SIGTERM', forwardSignal);
  try {
    const exitCode = await new Promise<number>((resolveExit, reject) => {
      child.once('error', reject);
      child.once('exit', (code, signal) => resolveExit(code ?? (signal ? 1 : 0)));
    });
    process.exitCode = exitCode;
  } finally {
    process.removeListener('SIGINT', forwardSignal);
    process.removeListener('SIGTERM', forwardSignal);
  }
}

if (require.main === module) void runLocal(process.argv.slice(2)).catch(reportCommandFailure);
