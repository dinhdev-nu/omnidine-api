import { Global, Injectable, Module } from '@nestjs/common';
import type { OnApplicationShutdown } from '@nestjs/common';
import { getConnectionToken, InjectConnection } from '@nestjs/mongoose';
import { createConnection } from 'mongoose';
import type { Connection } from 'mongoose';
import { AppConfigService } from 'src/config/config.service';
import { MongoTransactionService } from './mongo-transaction.service';

async function closeConnection(connection: Connection, timeoutMs: number): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      connection.close(true),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('Mongo shutdown deadline exceeded')), timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

@Injectable()
class MongoLifecycleService implements OnApplicationShutdown {
  constructor(
    @InjectConnection() private readonly connection: Connection,
    private readonly config: AppConfigService,
  ) {}

  async onApplicationShutdown(): Promise<void> {
    await closeConnection(this.connection, this.config.app.shutdownTimeoutMs);
  }
}

@Global()
@Module({
  providers: [
    {
      provide: getConnectionToken(),
      inject: [AppConfigService],
      useFactory: async (config: AppConfigService): Promise<Connection> => {
        const database = config.database;
        const connection = createConnection(database.mongodbUri, {
          serverSelectionTimeoutMS: database.serverSelectionTimeoutMs,
          connectTimeoutMS: database.connectTimeoutMs,
          socketTimeoutMS: database.socketTimeoutMs,
          retryReads: true,
          retryWrites: true,
          bufferCommands: false,
        });
        connection.on('error', () => undefined);
        try {
          return await connection.asPromise();
        } catch {
          await closeConnection(connection, config.app.shutdownTimeoutMs);
          throw new Error('Mongo initialization failed');
        }
      },
    },
    MongoLifecycleService,
    MongoTransactionService,
  ],
  exports: [getConnectionToken(), MongoTransactionService],
})
export class MongoModule {}
