import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { deepStrictEqual } from 'node:assert';
import { once } from 'node:events';
import { join } from 'node:path';

function waitForMessage(child: ChildProcess, expected: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const deadline = setTimeout(() => finish(new Error('Child startup deadline exceeded')), 20_000);
    const finish = (error?: Error): void => {
      clearTimeout(deadline);
      child.removeListener('message', onMessage);
      child.removeListener('exit', onExit);
      child.removeListener('error', onError);
      if (error) reject(error);
      else resolve();
    };
    const onMessage = (message: unknown): void => {
      if (message === expected) finish();
    };
    const onExit = (): void => finish(new Error('Child exited before its lifecycle checkpoint'));
    const onError = (): void => finish(new Error('Could not start lifecycle child'));
    child.on('message', onMessage);
    child.once('exit', onExit);
    child.once('error', onError);
  });
}

describe('application signal lifecycle', () => {
  it.each(['healthy', 'unavailable'])(
    'closes within its deadline with dependencies %s',
    async (mode) => {
      if (process.env.OMNIDINE_PROFILE !== 'test' || !process.env.OMNIDINE_ENV_FILE)
        throw new Error('An explicit isolated test environment is required.');
      const child = spawn(
        process.execPath,
        [
          '-r',
          require.resolve('ts-node/register/transpile-only'),
          '-r',
          require.resolve('tsconfig-paths/register'),
          join(__dirname, 'fixtures/shutdown-process.ts'),
        ],
        { env: process.env, stdio: ['ignore', 'pipe', 'pipe', 'ipc'], windowsHide: true },
      );
      let output = '';
      let errorOutput = '';
      child.stdout?.setEncoding('utf8');
      child.stdout?.on('data', (chunk: string) => {
        output += chunk;
      });
      child.stderr?.setEncoding('utf8');
      child.stderr?.on('data', (chunk: string) => {
        errorOutput = `${errorOutput}${chunk}`.slice(-6000);
      });
      try {
        await waitForMessage(child, 'started');
        if (mode === 'unavailable') {
          const disconnected = waitForMessage(child, 'disconnected');
          child.send('disconnect');
          await disconnected;
        }
        // The process can exit before the parent has received its final stdout/stderr chunks.
        const exited = once(child, 'close');
        const started = performance.now();
        // Windows does not deliver POSIX SIGTERM; emit the same Node signal event through IPC.
        if (process.platform === 'win32') child.send('omnidine.shutdown');
        else child.kill('SIGTERM');
        let deadline: ReturnType<typeof setTimeout> | undefined;
        try {
          const result = await Promise.race([
            exited,
            new Promise<never>((_, reject) => {
              deadline = setTimeout(() => reject(new Error('Shutdown did not finish')), 12_000);
            }),
          ]);
          const safeErrors = errorOutput
            .replace(/\b(?:mongodb(?:\+srv)?|rediss?):\/\/[^\s"'<>]+/giu, '[REDACTED]')
            .replace(/\b(?:Bearer|Basic)\s+[^\s,;"']+/giu, '[REDACTED]');
          const diagnostic = `Shutdown output:\n${output.slice(-6000)}\nStderr:\n${safeErrors}`;
          expect(performance.now() - started).toBeLessThan(12_000);
          deepStrictEqual(output.includes('application.stopped'), true, diagnostic);
          deepStrictEqual(output.includes('shutdown deadline exceeded'), false, diagnostic);
          deepStrictEqual(output.includes('Error happened during shutdown'), false, diagnostic);
          // Windows TerminateProcess reports code 1 after Nest re-sends the completed signal.
          deepStrictEqual(result[0], process.platform === 'win32' ? 1 : null, diagnostic);
          deepStrictEqual(result[1], process.platform === 'win32' ? null : 'SIGTERM', diagnostic);
        } finally {
          if (deadline) clearTimeout(deadline);
        }
      } finally {
        if (child.exitCode === null && child.signalCode === null) {
          child.kill('SIGKILL');
          await once(child, 'exit');
        }
      }
    },
    35_000,
  );
});
