import {
  assertMongoPrimary,
  assertRedisInstance,
  createMongoClient,
  createRedisClient,
  loadLocalEnvironment,
  parseLocalArguments,
  reportCommandFailure,
} from './local-environment';
import type { LocalEnvironment } from './local-environment';

export function assertResetConfirmation(
  environment: LocalEnvironment,
  confirmation?: string,
): void {
  if (confirmation !== environment.target.database) {
    throw new Error(`Reset requires --confirm ${environment.target.database} exactly.`);
  }
}

export async function resetLocalEnvironment(
  environment: LocalEnvironment,
  confirmation?: string,
): Promise<void> {
  assertResetConfirmation(environment, confirmation);
  const mongoClient = createMongoClient(environment);
  const redis = createRedisClient(environment);
  // Drivers also emit error events; the awaited connection/command supplies the CLI failure.
  redis.on('error', () => undefined);
  try {
    await mongoClient.connect();
    await redis.connect();
    // Verify both instances before the first destructive command.
    await assertMongoPrimary(mongoClient, environment);
    await assertRedisInstance(redis, environment);
    await mongoClient.db(environment.target.database).dropDatabase();
    await redis.flushdb();
  } finally {
    redis.disconnect();
    await mongoClient.close();
  }
}

async function main(): Promise<void> {
  const { profile, confirm } = parseLocalArguments(process.argv.slice(2), true);
  const environment = loadLocalEnvironment(profile);
  await resetLocalEnvironment(environment, confirm);
  console.log(
    `${environment.profile}: reset ${environment.target.database} and its dedicated Redis DB 0.`,
  );
}

if (require.main === module) void main().catch(reportCommandFailure);
