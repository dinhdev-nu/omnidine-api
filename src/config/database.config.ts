import { registerAs } from '@nestjs/config';

export interface DatabaseConfiguration {
  mongodbUri: string;
  redisHost: string;
  redisPort: number;
  redisPassword?: string;
  redisDb: number;
  serverSelectionTimeoutMs: number;
  connectTimeoutMs: number;
  socketTimeoutMs: number;
  redisCommandTimeoutMs: number;
  transactionTimeoutMs: number;
  maxCommitTimeMs: number;
}

export const databaseConfig = registerAs(
  'database',
  (): DatabaseConfiguration => ({
    mongodbUri: process.env.MONGO_URI ?? '',
    redisHost: process.env.REDIS_HOST ?? '127.0.0.1',
    redisPort: Number(process.env.REDIS_PORT ?? 6379),
    redisPassword: process.env.REDIS_PASSWORD,
    redisDb: Number(process.env.REDIS_DB ?? 0),
    serverSelectionTimeoutMs: 5_000,
    connectTimeoutMs: 5_000,
    socketTimeoutMs: 10_000,
    redisCommandTimeoutMs: 1_000,
    transactionTimeoutMs: 10_000,
    maxCommitTimeMs: 5_000,
  }),
);
