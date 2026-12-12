import { getConnectionToken } from '@nestjs/mongoose';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { hash } from 'bcrypt';
import type { ClientSession, Connection } from 'mongoose';
import { Types } from 'mongoose';
import { createHash, randomUUID } from 'node:crypto';
import { Server } from 'node:http';
import { RedisService } from 'src/infrastructure/redis/redis.service';
import { AUTH_POLICY } from 'src/modules/auth/auth.constants';
import { Order } from 'src/modules/orders/persistence/order.schema';
import { UserRepository } from 'src/modules/users/persistence/user.repository';
import { User } from 'src/modules/users/persistence/user.schema';
import type { SystemRole, UserStatus } from 'src/modules/users/user.constants';
import { loadLocalEnvironment } from '../../scripts/local-environment';
import { record, string } from './auth-test-app';
import { checkExchange } from './openapi-contract';
import { clearLoopbackQuotas } from './test-ip-quotas';
import type { AuthHttpResult } from './auth-test-app';
import type { TenantActor } from './tenant-test-app';
import { clearTestEmail, deliveredOtp } from './test-inbox';

export interface CatalogTestApp {
  app: NestExpressApplication;
  db: Connection;
  redis: RedisService;
  request(
    path: string,
    body?: unknown,
    options?: { method?: string; token?: string | null },
  ): Promise<AuthHttpResult>;
  fixture(options?: { status?: UserStatus; systemRole?: SystemRole }): Promise<TenantActor>;
  signup(fullName: string): Promise<TenantActor>;
  restaurant(owner: TenantActor, input?: Record<string, unknown>): Promise<Record<string, unknown>>;
  category(
    owner: TenantActor,
    restaurantId: string,
    input?: Record<string, unknown>,
  ): Promise<Record<string, unknown>>;
  item(
    owner: TenantActor,
    restaurantId: string,
    categoryId: string,
    input?: Record<string, unknown>,
  ): Promise<Record<string, unknown>>;
  table(
    owner: TenantActor,
    restaurantId: string,
    input?: Record<string, unknown>,
  ): Promise<Record<string, unknown>>;
  staff(owner: TenantActor, restaurantId: string, recipient: TenantActor): Promise<void>;
  openOrder(
    restaurantId: string,
    actorId: Types.ObjectId,
    options?: {
      id?: Types.ObjectId;
      table?: Record<string, unknown>;
      item?: Record<string, unknown>;
    },
    session?: ClientSession,
  ): Promise<Types.ObjectId>;
  clearIpQuotas(): Promise<void>;
  close(): Promise<void>;
}

export function rows(page: Record<string, unknown>): Record<string, unknown>[] {
  if (!Array.isArray(page.data)) throw new Error('Expected a page of records.');
  return page.data.map(record);
}

export async function catalogTestApp(): Promise<CatalogTestApp> {
  if (
    process.env.OMNIDINE_PROFILE !== 'test' ||
    !process.env.OMNIDINE_ENV_FILE ||
    process.env.NODE_ENV !== 'test'
  )
    throw new Error('An explicit isolated test profile is required.');
  const environment = await loadLocalEnvironment({
    profile: 'test',
    envFile: process.env.OMNIDINE_ENV_FILE,
  });
  if (environment.mongoUri !== process.env.MONGO_URI) throw new Error('Test database mismatch.');
  // ConfigModule must read the explicit test environment before the application module is loaded.
  const { createApplication } = await import('../../src/main');
  const app = await createApplication();
  await app.listen(0, '127.0.0.1');
  const server: unknown = app.getHttpServer();
  if (!(server instanceof Server)) throw new Error('Expected HTTP server.');
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Expected test listener.');
  const url = `http://127.0.0.1:${address.port}`;
  const origin = string(environment.values.CORS_ORIGIN?.split(',')[0]);
  const db = app.get<Connection>(getConnectionToken());
  const redis = app.get(RedisService);
  for (const model of Object.values(db.models)) await model.createIndexes();
  const ownEmails: string[] = [];
  const signupEmails: string[] = [];
  const passwordHash = await hash('Password 123!', AUTH_POLICY.bcryptCost);
  const request: CatalogTestApp['request'] = async (path, body, options = {}) => {
    const method = options.method ?? (body === undefined ? 'GET' : 'POST');
    const response = await fetch(url + path, {
      method,
      headers: {
        Connection: 'close',
        'Content-Type': 'application/json',
        Origin: origin,
        'X-Requested-With': 'OmniDine',
        ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(15_000),
    });
    const parsed = record(await response.json());
    checkExchange(method, path, body, response, parsed);
    return {
      status: response.status,
      body: parsed,
      data: parsed.data ? record(parsed.data) : {},
      cookie: response.headers.get('set-cookie'),
      retryAfter: response.headers.get('retry-after'),
    };
  };
  async function created(
    path: string,
    body: unknown,
    actor: TenantActor,
  ): Promise<Record<string, unknown>> {
    const result = await request(path, body, { token: actor.token });
    if (result.status !== 201)
      throw new Error(`Catalog fixture creation failed at ${path}: ${result.status}`);
    return result.data;
  }
  return {
    app,
    db,
    redis,
    request,
    async signup(fullName) {
      const email = `signup-${randomUUID()}@omnidine.test`;
      const password = randomUUID();
      signupEmails.push(email);
      const registered = await request('/auths/register', { email, password, full_name: fullName });
      expect(registered.status).toBe(201);
      expect(registered.data).toEqual({ email, verification_required: true });
      expect(registered.cookie).toBeNull();
      const verified = await request('/auths/verify-otp', {
        email,
        otp: await deliveredOtp(environment.inboxUrl, email),
      });
      expect(verified.status).toBe(200);
      expect(verified.cookie).toBeNull();
      const signedIn = await request('/auths/login', { email, password });
      expect(signedIn.status).toBe(200);
      const user = record(signedIn.data.user);
      expect(user).toMatchObject({
        email,
        full_name: fullName,
        status: 'active',
        system_role: 'user',
      });
      return {
        id: new Types.ObjectId(string(user.id)),
        email,
        fullName,
        token: string(signedIn.data.access_token),
      };
    },
    async fixture(options = {}) {
      const email = `catalog-${randomUUID()}@omnidine.test`;
      const user = await app
        .get(UserRepository)
        .createPending({ email, passwordHash, fullName: 'Catalog User' });
      ownEmails.push(email);
      const status = options.status ?? 'active';
      await db.collection<User>('users').updateOne(
        { _id: user._id },
        {
          $set: {
            status,
            system_role: options.systemRole ?? 'user',
            email_verified_at: status === 'pending' ? null : new Date(),
          },
        },
      );
      let token: string | null = null;
      if (status === 'active') {
        const signedIn = await request('/auths/login', { email, password: 'Password 123!' });
        if (signedIn.status !== 200) throw new Error('Catalog fixture login failed.');
        token = string(signedIn.data.access_token);
      }
      return { id: user._id, email, fullName: user.full_name, token };
    },
    restaurant: (owner, input = {}) =>
      created(
        '/restaurants',
        {
          name: 'Catalog Restaurant',
          slug: `catalog-${randomUUID()}`,
          address: '12 Example Street',
          city: 'Ho Chi Minh City',
          ...input,
        },
        owner,
      ),
    category: (owner, restaurantId, input = {}) =>
      created(
        `/restaurants/${restaurantId}/menu/categories`,
        {
          name: 'Main dishes',
          ...input,
        },
        owner,
      ),
    item: (owner, restaurantId, categoryId, input = {}) =>
      created(
        `/restaurants/${restaurantId}/menu/items`,
        {
          category_id: categoryId,
          name: 'Test dish',
          base_price: 10_000,
          ...input,
        },
        owner,
      ),
    table: (owner, restaurantId, input = {}) =>
      created(
        `/restaurants/${restaurantId}/tables`,
        {
          table_number: `T-${randomUUID().slice(0, 10)}`,
          capacity: 4,
          ...input,
        },
        owner,
      ),
    async staff(owner, restaurantId, recipient) {
      const invitation = await request(
        `/restaurants/${restaurantId}/staff`,
        { email: recipient.email },
        { token: owner.token },
      );
      if (invitation.status !== 201) throw new Error('Expected a new staff invitation.');
      const accepted = await request(
        `/users/me/invitations/${string(invitation.data.id)}/respond`,
        {
          action: 'accept',
          expected_version: invitation.data.version,
        },
        { token: recipient.token },
      );
      if (accepted.status !== 200) throw new Error('Staff fixture acceptance failed.');
    },
    async openOrder(restaurantId, actorId, options = {}, session) {
      const table = options.table;
      const item = options.item;
      const [order] = await db.model<Order>(Order.name).create(
        [
          {
            _id: options.id ?? new Types.ObjectId(),
            restaurant_id: new Types.ObjectId(restaurantId),
            order_number: `C-${randomUUID().slice(0, 12)}`,
            order_type: table ? 'dine_in' : 'takeaway',
            source: 'pos',
            created_by_user_id: actorId,
            table_id: table ? new Types.ObjectId(string(table.id)) : null,
            table_snapshot: table ? { table_number: table.table_number, name: table.name } : null,
            customer_name: 'Private Customer',
            customer_phone: 'Private Phone',
            notes: 'Private Order Note',
            request_id: randomUUID(),
            request_fingerprint: 'a'.repeat(64),
            status: 'confirmed',
            items: [
              {
                menu_item_id: item ? new Types.ObjectId(string(item.id)) : new Types.ObjectId(),
                item_name: item?.name ?? 'Snapshot dish',
                unit_price: 10_000,
                quantity: 1,
                total_price: 10_000,
                status: 'pending',
              },
            ],
            subtotal: 10_000,
            total_amount: 10_000,
          },
        ],
        { session },
      );
      if (!order) throw new Error('Expected an Order fixture.');
      return order._id;
    },
    clearIpQuotas: () => clearLoopbackQuotas(redis),
    async close() {
      try {
        const ownUserIds = await db.collection<User>('users').distinct('_id', {
          email: { $in: [...ownEmails, ...signupEmails] },
        });
        const restaurants = await db
          .collection<{ _id: Types.ObjectId }>('restaurants')
          .find({ owner_id: { $in: ownUserIds } })
          .toArray();
        const restaurantIds = restaurants.map((restaurant) => restaurant._id);
        for (const collection of [
          'payments',
          'orders',
          'menu_items',
          'menu_categories',
          'tables',
          'staff',
        ])
          await db.collection(collection).deleteMany({ restaurant_id: { $in: restaurantIds } });
        await db.collection('staff').deleteMany({ user_id: { $in: ownUserIds } });
        await db.collection('restaurants').deleteMany({ _id: { $in: restaurantIds } });
        await db.collection('user_sessions').deleteMany({ user_id: { $in: ownUserIds } });
        await db.collection('users').deleteMany({ _id: { $in: ownUserIds } });
        for (const email of signupEmails) await clearTestEmail(environment.inboxUrl, redis, email);
        for (const email of ownEmails) {
          const digest = createHash('sha256').update(email).digest('hex');
          await redis.client.del(`omnidine:throttle:auth:test:login:email:${digest}`);
        }
      } finally {
        await app.close();
      }
    },
  };
}
