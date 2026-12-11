import { randomUUID } from 'node:crypto';
import { setTimeout } from 'node:timers/promises';
import { createTransport } from 'nodemailer';
import {
  assertMongoPrimary,
  assertRedisInstance,
  createMongoClient,
  createRedisClient,
  loadLocalEnvironment,
  LocalEnvironment,
} from '../../scripts/local-environment';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

async function findMessageId(
  environment: LocalEnvironment,
  subject: string,
): Promise<string> {
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    const response = await fetch(
      `${environment.inboxUrl}/api/v1/search?query=${encodeURIComponent(`subject:${subject}`)}`,
      { signal: AbortSignal.timeout(3000) },
    );
    if (!response.ok)
      throw new Error(`Mailpit search returned HTTP ${response.status}.`);
    const result: unknown = await response.json();
    if (!isRecord(result) || !Array.isArray(result.messages)) {
      throw new Error('Mailpit search did not return a message list.');
    }
    for (const message of result.messages) {
      if (
        isRecord(message) &&
        message.Subject === subject &&
        typeof message.ID === 'string'
      ) {
        return message.ID;
      }
    }
    await setTimeout(100);
  }
  throw new Error(
    'The test SMTP message did not reach the selected Mailpit inbox.',
  );
}

describe('B1 dedicated test dependencies', () => {
  let environment: LocalEnvironment;

  beforeAll(async () => {
    if (
      process.env.OMNIDINE_PROFILE !== 'test' ||
      !process.env.OMNIDINE_ENV_FILE
    ) {
      throw new Error(
        'Run this integration suite with the explicit test profile and OMNIDINE_ENV_FILE.',
      );
    }
    environment = await loadLocalEnvironment({
      profile: 'test',
      envFile: process.env.OMNIDINE_ENV_FILE,
    });
  });

  it('commits and rolls back real Mongo transactions on the test replica set', async () => {
    const client = createMongoClient(environment);
    const collectionName = `_b1_environment_${randomUUID().replaceAll('-', '')}`;
    try {
      await client.connect();
      await assertMongoPrimary(client, environment);
      const database = client.db(environment.target.database);
      const collection = await database.createCollection<{ marker: string }>(
        collectionName,
      );
      const session = client.startSession();
      try {
        await session.withTransaction(async () => {
          await collection.insertOne({ marker: 'committed' }, { session });
        });
        expect(await collection.countDocuments({ marker: 'committed' })).toBe(
          1,
        );

        await expect(
          session.withTransaction(async () => {
            await collection.insertOne({ marker: 'rolled-back' }, { session });
            throw new Error('intentional B1 rollback');
          }),
        ).rejects.toThrow('intentional B1 rollback');
        expect(await collection.countDocuments({ marker: 'rolled-back' })).toBe(
          0,
        );
        expect(await collection.countDocuments()).toBe(1);
      } finally {
        await session.endSession();
        await collection.drop();
      }
    } finally {
      await client.close();
    }
  }, 20000);

  it('expires a real Redis key on the dedicated test instance', async () => {
    const redis = createRedisClient(environment);
    const key = `omnidine:test:b1:${randomUUID()}`;
    redis.on('error', () => undefined);
    try {
      await redis.connect();
      await assertRedisInstance(redis, environment);
      await redis.set(key, 'b1-smoke', 'PX', 1000);
      expect(await redis.get(key)).toBe('b1-smoke');
      expect(await redis.pttl(key)).toBeGreaterThan(0);
      const deadline = Date.now() + 3000;
      while ((await redis.get(key)) !== null && Date.now() < deadline)
        await setTimeout(50);
      expect(await redis.get(key)).toBeNull();
    } finally {
      if (redis.status === 'ready') await redis.del(key);
      redis.disconnect();
    }
  }, 10000);

  it('delivers SMTP to the selected test inbox without using an external provider', async () => {
    const subject = `OmniDine-B1-${randomUUID()}`;
    const transport = createTransport({
      ...environment.smtp,
      secure: false,
      ignoreTLS: true,
      connectionTimeout: 5000,
      greetingTimeout: 5000,
      socketTimeout: 5000,
    });
    let messageId: string | undefined;
    let cleanupError: Error | undefined;
    try {
      await transport.sendMail({
        from: 'b1@omnidine.test',
        to: 'inbox@omnidine.test',
        subject,
        text: 'Local B1 SMTP delivery check.',
      });
      messageId = await findMessageId(environment, subject);
      expect(messageId.length).toBeGreaterThan(0);
    } finally {
      transport.close();
      if (messageId) {
        try {
          const response = await fetch(
            `${environment.inboxUrl}/api/v1/messages`,
            {
              method: 'DELETE',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ IDs: [messageId] }),
              signal: AbortSignal.timeout(3000),
            },
          );
          if (!response.ok) {
            cleanupError = new Error(
              `Mailpit message cleanup returned HTTP ${response.status}.`,
            );
          }
        } catch (error: unknown) {
          cleanupError =
            error instanceof Error
              ? error
              : new Error('Mailpit message cleanup failed.');
        }
      }
    }
    if (cleanupError) throw cleanupError;
  }, 20000);
});
