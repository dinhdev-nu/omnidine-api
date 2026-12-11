import { getConnectionToken } from '@nestjs/mongoose';
import type { Connection } from 'mongoose';
import { createApplication } from 'src/main';
import { RedisService } from 'src/infrastructure/redis/redis.service';
import { AppLoggerService } from 'src/infrastructure/logging/logger.service';

async function run(): Promise<void> {
  const app = await createApplication();
  const logger = app.get<AppLoggerService>(AppLoggerService);
  logger.error = (message: unknown, ...parameters: unknown[]): void => {
    // Preserve a redacted error summary when Nest passes its shutdown stack as a string.
    AppLoggerService.prototype.error.call(logger, message, ...parameters, {
      diagnostic: parameters
        .filter((value): value is string => typeof value === 'string')
        .map((value) => value.split('\n')[0]),
    });
  };
  await app.listen(0, '127.0.0.1');
  process.on('message', (message: unknown) => {
    if (message === 'disconnect') {
      void (async () => {
        app.get(RedisService).client.disconnect();
        await app.get<Connection>(getConnectionToken()).close(true);
        process.send?.('disconnected');
      })().catch(() => process.exit(1));
    }
  });
  process.send?.('started');
}

void run().catch(() => {
  process.stderr.write('Shutdown fixture failed to start.\n');
  process.exit(1);
});
