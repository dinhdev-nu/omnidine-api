import { setTimeout } from 'node:timers/promises';
import { mongo } from 'mongoose';
import { ensureIndexes } from './ensure-indexes';
import {
  assertMongoPrimary,
  loadLocalEnvironment,
  parseLocalArguments,
  reportCommandFailure,
} from './local-environment';
import type { LocalEnvironment } from './local-environment';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function assertReplicaConfiguration(value: unknown, environment: LocalEnvironment): void {
  const config = isRecord(value) ? value.config : undefined;
  const members = isRecord(config) ? config.members : undefined;
  const member: unknown = Array.isArray(members) && members.length === 1 ? members[0] : undefined;
  if (
    !isRecord(config) ||
    config._id !== environment.target.replicaSet ||
    !isRecord(member) ||
    member._id !== 0 ||
    member.host !== `${environment.target.mongoService}:27017`
  ) {
    throw new Error(
      'The existing replica configuration differs from this local profile; refusing to reconfigure.',
    );
  }
}

export async function initializeReplicaSet(environment: LocalEnvironment): Promise<void> {
  // An uninitiated replica set cannot satisfy the driver's replicaSet selection yet.
  const bootstrap = new URL(environment.mongoUri);
  bootstrap.searchParams.delete('replicaSet');
  const client = new mongo.MongoClient(bootstrap.toString(), {
    serverSelectionTimeoutMS: 5000,
    connectTimeoutMS: 5000,
    socketTimeoutMS: 10000,
  });
  try {
    await client.connect();
    const admin = client.db('admin');
    try {
      const configuration: unknown = await admin.command({
        replSetGetConfig: 1,
      });
      assertReplicaConfiguration(configuration, environment);
    } catch (error: unknown) {
      if (!(error instanceof mongo.MongoServerError) || error.code !== 94) throw error;
      try {
        await admin.command({
          replSetInitiate: {
            _id: environment.target.replicaSet,
            members: [{ _id: 0, host: `${environment.target.mongoService}:27017` }],
          },
        });
      } catch (initError: unknown) {
        // Another invocation may have completed the same idempotent initialization.
        if (!(initError instanceof mongo.MongoServerError) || initError.code !== 23) {
          throw initError;
        }
      }
    }

    const configuration: unknown = await admin.command({ replSetGetConfig: 1 });
    assertReplicaConfiguration(configuration, environment);
    const deadline = Date.now() + 30000;
    while (Date.now() < deadline) {
      const hello: unknown = await admin.command({ hello: 1 });
      if (isRecord(hello) && hello.isWritablePrimary === true) {
        await assertMongoPrimary(client, environment);
        return;
      }
      await setTimeout(250);
    }
    throw new Error('The local replica set did not become PRIMARY within 30 seconds.');
  } finally {
    await client.close();
  }
}

async function main(): Promise<void> {
  const { profile } = parseLocalArguments(process.argv.slice(2));
  const environment = loadLocalEnvironment(profile);
  await initializeReplicaSet(environment);
  console.log(`${environment.profile}: replica set ${environment.target.replicaSet} is PRIMARY.`);
  await ensureIndexes(environment);
}

if (require.main === module) void main().catch(reportCommandFailure);
