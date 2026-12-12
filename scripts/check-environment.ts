import { createTransport } from 'nodemailer';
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

export async function checkLocalEnvironment(environment: LocalEnvironment): Promise<void> {
  const mongoClient = createMongoClient(environment);
  const redis = createRedisClient(environment);
  const smtp = createTransport({
    ...environment.smtp,
    secure: false,
    ignoreTLS: true,
    connectionTimeout: 5000,
    greetingTimeout: 5000,
    socketTimeout: 5000,
  });
  redis.on('error', () => undefined);
  try {
    await mongoClient.connect();
    await assertMongoPrimary(mongoClient, environment);
    await mongoClient.db(environment.target.database).command({ ping: 1 });
    await redis.connect();
    await assertRedisInstance(redis, environment);
    if ((await redis.ping()) !== 'PONG') throw new Error('The local Redis ping failed.');
    await smtp.verify();
    const inbox = await fetch(`${environment.inboxUrl}/api/v1/messages`, {
      signal: AbortSignal.timeout(5000),
    });
    if (!inbox.ok) throw new Error(`The local Mailpit inbox returned HTTP ${inbox.status}.`);
  } finally {
    smtp.close();
    redis.disconnect();
    await mongoClient.close();
  }
}

async function main(): Promise<void> {
  const { profile } = parseLocalArguments(process.argv.slice(2));
  const environment = loadLocalEnvironment(profile);
  await checkLocalEnvironment(environment);
  console.log(`${environment.profile}: Mongo PRIMARY, Redis and the SMTP inbox are ready.`);
}

if (require.main === module) void main().catch(reportCommandFailure);
