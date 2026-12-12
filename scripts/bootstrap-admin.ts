import 'reflect-metadata';
import { compare, hash } from 'bcrypt';
import { validateSync } from 'class-validator';
import { mongo, Types } from 'mongoose';
import { AUTH_POLICY } from 'src/modules/auth/auth.constants';
import { Password } from 'src/modules/auth/dto/credential-validation';
import type { User } from 'src/modules/users/persistence/user.schema';
import {
  assertMongoPrimary,
  createMongoClient,
  loadLocalEnvironment,
  parseLocalArguments,
  reportCommandFailure,
} from './local-environment';
import type { LocalEnvironment } from './local-environment';

class SeedCredential {
  @Password()
  declare password: string;
}

export function seedPassword(
  key: 'OMNIDINE_ADMIN_PASSWORD' | 'OMNIDINE_SEED_PASSWORD',
  values: NodeJS.ProcessEnv = process.env,
): string {
  const password = values[key];
  if (!password || validateSync(Object.assign(new SeedCredential(), { password })).length)
    throw new Error(
      `Set ${key} to a valid local password (8–64 characters, up to 72 UTF-8 bytes).`,
    );
  return password;
}

export async function localUser(
  email: string,
  fullName: string,
  password: string,
  now: Date,
): Promise<User> {
  return {
    _id: new Types.ObjectId(),
    email,
    password_hash: await hash(password, AUTH_POLICY.bcryptCost),
    full_name: fullName,
    phone: null,
    system_role: 'user',
    status: 'active',
    email_verified_at: now,
    last_login_at: null,
    status_reason: null,
    status_changed_by_user_id: null,
    status_changed_at: null,
    created_at: now,
    updated_at: now,
  };
}

// Seed inserts only. Require the global unique keys before resolving any existing identity.
async function requireUniqueKey(db: mongo.Db, collection: string, field: string): Promise<void> {
  const indexes = await db.collection(collection).indexes();
  if (
    !indexes.some(
      (index) =>
        index.unique &&
        !index.sparse &&
        !index.partialFilterExpression &&
        Object.keys(index.key).length === 1 &&
        index.key[field] === 1,
    )
  )
    throw new Error(`Missing unique index on ${collection}.${field}. Run env:indexes first.`);
}

export async function bootstrapAdmin(
  environment: LocalEnvironment,
  password: string,
  seed?: (db: mongo.Db, session: mongo.ClientSession, adminId: Types.ObjectId) => Promise<void>,
): Promise<void> {
  const client = createMongoClient(environment);
  try {
    await client.connect();
    await assertMongoPrimary(client, environment);
    const db = client.db(environment.target.database);
    await requireUniqueKey(db, 'users', 'email');
    if (seed) {
      await requireUniqueKey(db, 'restaurants', 'slug');
      await requireUniqueKey(db, 'tables', 'qr_code');
    }
    const users = db.collection<User>('users');
    const admin = await localUser('admin@omnidine.test', 'Demo Admin', password, new Date());
    admin.system_role = 'admin';
    await client.withSession((session) =>
      session.withTransaction(
        async () => {
          const current = await users.findOne({ email: admin.email }, { session });
          if (!current) {
            await users.insertOne(admin, { session });
          } else if (
            current.system_role !== 'admin' ||
            current.status !== 'active' ||
            !(current.email_verified_at instanceof Date) ||
            !(await compare(password, current.password_hash))
          ) {
            throw new Error('Local Admin identity conflicts with an existing account.');
          }
          await seed?.(db, session, current?._id ?? admin._id);
        },
        { readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' }, timeoutMS: 10_000 },
      ),
    );
  } catch (error: unknown) {
    if (error instanceof mongo.MongoServerError && error.code === 11000)
      throw new Error('Seed conflicts with existing data. No fixture was overwritten.');
    if (error instanceof mongo.MongoServerError && error.code === 26)
      throw new Error('Missing collections. Run env:indexes first.');
    if (error instanceof mongo.MongoError)
      throw new Error('Could not confirm local seed. Check the database before retrying.');
    throw error;
  } finally {
    await client.close();
  }
}

async function main(): Promise<void> {
  const { profile } = parseLocalArguments(process.argv.slice(2));
  const environment = loadLocalEnvironment(profile);
  const password = seedPassword('OMNIDINE_ADMIN_PASSWORD', {
    ...environment.values,
    ...process.env,
  });
  await bootstrapAdmin(environment, password);
  console.log(`${profile}: local Admin is ready.`);
}

if (require.main === module) void main().catch(reportCommandFailure);
