import { Injectable } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import type { ClientSession, Connection } from 'mongoose';
import { AppConfigService } from 'src/config/config.service';

@Injectable()
export class MongoTransactionService {
  constructor(
    @InjectConnection() private readonly connection: Connection,
    private readonly config: AppConfigService,
  ) {}

  // The caller owns policy and must use this session for every sequential Mongo operation.
  // A driver retry can re-enter the callback, so external side effects belong after commit.
  async run<T>(callback: (session: ClientSession) => Promise<T>): Promise<T> {
    const session = await this.connection.startSession();
    try {
      return await session.withTransaction(() => callback(session), {
        readConcern: { level: 'snapshot' },
        writeConcern: { w: 'majority' },
        maxCommitTimeMS: this.config.database.maxCommitTimeMs,
        timeoutMS: this.config.database.transactionTimeoutMs,
      });
    } finally {
      await session.endSession();
    }
  }
}
