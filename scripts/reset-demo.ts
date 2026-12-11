import {
  assertMongoPrimary,
  assertRedisInstance,
  createMongoClient,
  createRedisClient,
  loadLocalEnvironment,
  LocalEnvironment,
  parseLocalArguments,
  reportCommandFailure,
} from './local-environment';

export function assertResetConfirmation(
  environment: LocalEnvironment,
  confirmation?: string,
): void {
  if (confirmation !== environment.target.database) {
    throw new Error(
      `Reset requires --confirm ${environment.target.database} exactly.`,
    );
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
  const options = parseLocalArguments(process.argv.slice(2), true);
  const environment = await loadLocalEnvironment(options);
  await resetLocalEnvironment(environment, options.confirm);
  console.log(
    `${environment.profile}: reset ${environment.target.database} and its dedicated Redis DB 0.`,
  );
}

if (require.main === module) void main().catch(reportCommandFailure);
