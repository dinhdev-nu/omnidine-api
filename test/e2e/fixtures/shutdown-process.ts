import { getConnectionToken } from '@nestjs/mongoose';
import type { Connection } from 'mongoose';
import { createApplication } from 'src/main';
import { RedisService } from 'src/infrastructure/redis/redis.service';

async function run(): Promise<void> {
  const app = await createApplication();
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
