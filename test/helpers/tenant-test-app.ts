import { Controller, Get, HttpCode, Post } from '@nestjs/common';
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR, APP_PIPE } from '@nestjs/core';
import { getConnectionToken } from '@nestjs/mongoose';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { hash } from 'bcrypt';
import * as cookieParser from 'cookie-parser';
import { json } from 'express';
import type { ClientSession, Connection } from 'mongoose';
import { Types } from 'mongoose';
import { createHash, randomUUID } from 'node:crypto';
import { Server } from 'node:http';
import { AppConfigModule } from 'src/config/config.module';
import { ApiExceptionFilter } from 'src/infrastructure/http/filters/api-exception.filter';
import { ResponseEnvelopeInterceptor } from 'src/infrastructure/http/interceptors/response-envelope.interceptor';
import { CorrelationIdMiddleware } from 'src/infrastructure/http/middleware/correlation-id.middleware';
import { createValidationPipe } from 'src/infrastructure/http/pipes/strict-validation.pipe';
import { LoggingModule } from 'src/infrastructure/logging/logging.module';
import { RedisService } from 'src/infrastructure/redis/redis.service';
import { IpThrottleGuard } from 'src/infrastructure/throttling/ip-throttle.guard';
import { ActorMutationThrottleGuard } from 'src/infrastructure/throttling/actor-mutation-throttle.guard';
import { ThrottlingModule } from 'src/infrastructure/throttling/throttling.module';
import { AUTH_POLICY } from 'src/modules/auth/auth.constants';
import { AuthModule } from 'src/modules/auth/auth.module';
import { AccountSessionGuard } from 'src/modules/auth/guards/account-session.guard';
import { SystemRoleGuard } from 'src/modules/auth/guards/system-role.guard';
import { Order } from 'src/modules/orders/persistence/order.schema';
import { CurrentRestaurant } from 'src/modules/restaurants/access/current-restaurant.decorator';
import { RestaurantAccessGuard } from 'src/modules/restaurants/access/restaurant-access.guard';
import type { RestaurantAccessContext } from 'src/modules/restaurants/access/restaurant-access.types';
import { RestaurantCapabilities } from 'src/modules/restaurants/access/restaurant-capabilities.decorator';
import { RestaurantsAccessModule } from 'src/modules/restaurants/access/restaurants-access.module';
import { RestaurantsModule } from 'src/modules/restaurants/restaurants.module';
import { StaffModule } from 'src/modules/staff/staff.module';
import { UserRepository } from 'src/modules/users/persistence/user.repository';
import { User } from 'src/modules/users/persistence/user.schema';
import type { SystemRole, UserStatus } from 'src/modules/users/user.constants';
import { UsersModule } from 'src/modules/users/users.module';
import { loadLocalEnvironment } from '../../scripts/local-environment';
import { record, string } from './auth-test-app';
import type { AuthHttpResult } from './auth-test-app';

@Controller('tenant-test/:restaurantId')
class TenantAccessTestController {
  @Get('access')
  @RestaurantCapabilities('operations:access')
  access(@CurrentRestaurant() context: RestaurantAccessContext): RestaurantAccessContext {
    return context;
  }

  @Post('mutation')
  @HttpCode(200)
  @RestaurantCapabilities('operations:access')
  mutation(): { accepted: true } {
    return { accepted: true };
  }
}

export interface TenantActor {
  id: Types.ObjectId;
  email: string;
  fullName: string;
  token: string | null;
}

export interface TenantTestApp {
  app: NestExpressApplication;
  db: Connection;
  redis: RedisService;
  request(
    path: string,
    body?: unknown,
    options?: { method?: string; token?: string | null },
  ): Promise<AuthHttpResult>;
  fixture(options?: {
    status?: UserStatus;
    systemRole?: SystemRole;
    fullName?: string;
  }): Promise<TenantActor>;
  restaurant(owner: TenantActor, input?: Record<string, unknown>): Promise<Record<string, unknown>>;
  saleableCatalog(
    restaurantId: string,
  ): Promise<{ categoryId: Types.ObjectId; itemId: Types.ObjectId }>;
  openOrder(
    restaurantId: string,
    actorId: Types.ObjectId,
    session?: ClientSession,
  ): Promise<Types.ObjectId>;
  clearIpQuotas(): Promise<void>;
  close(): Promise<void>;
}

export function gate(): {
  reached: Promise<void>;
  wait: Promise<void>;
  arrive: () => void;
  release: () => void;
} {
  let arrive = (): void => undefined;
  let release = (): void => undefined;
  let deadline: ReturnType<typeof setTimeout> | undefined;
  return {
    reached: new Promise<void>((resolve, reject) => {
      deadline = setTimeout(() => reject(new Error('Concurrency barrier was not reached.')), 4000);
      deadline.unref();
      arrive = () => {
        if (deadline) clearTimeout(deadline);
        resolve();
      };
    }),
    wait: new Promise<void>((resolve) => {
      release = resolve;
    }),
    arrive: () => arrive(),
    release: () => {
      if (deadline) clearTimeout(deadline);
      release();
    },
  };
}

export async function tenantTestApp(): Promise<TenantTestApp> {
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
  if (environment.mongoUri !== process.env.MONGO_URI) throw new Error('Test database mismatch');
  const module = await Test.createTestingModule({
    controllers: [TenantAccessTestController],
    imports: [
      AppConfigModule,
      LoggingModule,
      ThrottlingModule,
      AuthModule,
      UsersModule,
      RestaurantsAccessModule,
      RestaurantsModule,
      StaffModule,
    ],
    providers: [
      CorrelationIdMiddleware,
      { provide: APP_GUARD, useExisting: IpThrottleGuard },
      { provide: APP_GUARD, useExisting: AccountSessionGuard },
      { provide: APP_GUARD, useExisting: SystemRoleGuard },
      { provide: APP_GUARD, useExisting: RestaurantAccessGuard },
      { provide: APP_GUARD, useExisting: ActorMutationThrottleGuard },
      { provide: APP_PIPE, useFactory: createValidationPipe },
      { provide: APP_FILTER, useClass: ApiExceptionFilter },
      { provide: APP_INTERCEPTOR, useClass: ResponseEnvelopeInterceptor },
    ],
  }).compile();
  const app = module.createNestApplication<NestExpressApplication>({ bodyParser: false });
  app.use(app.get(CorrelationIdMiddleware).use.bind(app.get(CorrelationIdMiddleware)));
  app.use(json({ limit: '1mb', strict: true }));
  app.use(cookieParser());
  await app.listen(0, '127.0.0.1');
  const server: unknown = app.getHttpServer();
  if (!(server instanceof Server)) throw new Error('Expected HTTP server');
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Expected test listener');
  const url = `http://127.0.0.1:${address.port}`;
  const origin = string(environment.values.CORS_ORIGIN?.split(',')[0]);
  const db = app.get<Connection>(getConnectionToken());
  const redis = app.get(RedisService);
  for (const model of Object.values(db.models)) await model.createIndexes();
  const ownUserIds: Types.ObjectId[] = [];
  const ownEmails: string[] = [];
  const passwordHash = await hash('Password 123!', AUTH_POLICY.bcryptCost);
  const request: TenantTestApp['request'] = async (path, body, options = {}) => {
    const response = await fetch(url + path, {
      method: options.method ?? (body === undefined ? 'GET' : 'POST'),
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
    return {
      status: response.status,
      body: parsed,
      data: parsed.data ? record(parsed.data) : {},
      cookie: response.headers.get('set-cookie'),
      retryAfter: response.headers.get('retry-after'),
    };
  };
  return {
    app,
    db,
    redis,
    request,
    async fixture(options = {}) {
      const email = `tenant-${randomUUID()}@omnidine.test`;
      const fullName = options.fullName ?? 'Tenant User';
      const user = await app.get(UserRepository).createPending({ email, passwordHash, fullName });
      ownUserIds.push(user._id);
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
        if (signedIn.status !== 200) throw new Error('Tenant fixture login failed.');
        token = string(signedIn.data.access_token);
      }
      return { id: user._id, email, fullName, token };
    },
    async restaurant(owner, input = {}) {
      const result = await request(
        '/restaurants',
        {
          name: 'Tenant Restaurant',
          slug: `tenant-${randomUUID()}`,
          address: '12 Example Street',
          city: 'Ho Chi Minh City',
          ...input,
        },
        { token: owner.token },
      );
      if (result.status !== 201)
        throw new Error(`Restaurant fixture creation failed: ${result.status}`);
      return result.data;
    },
    async saleableCatalog(restaurantId) {
      const categoryId = new Types.ObjectId();
      const itemId = new Types.ObjectId();
      const now = new Date();
      await db.collection('menu_categories').insertOne({
        _id: categoryId,
        restaurant_id: new Types.ObjectId(restaurantId),
        name: 'Main dishes',
        description: null,
        sort_order: 0,
        is_active: true,
        created_at: now,
        updated_at: now,
        __v: 0,
      });
      await db.collection('menu_items').insertOne({
        _id: itemId,
        restaurant_id: new Types.ObjectId(restaurantId),
        category_id: categoryId,
        name: 'Test dish',
        description: null,
        base_price: 10_000,
        image_url: null,
        image_public_id: null,
        is_available: true,
        sort_order: 0,
        deleted_at: null,
        created_at: now,
        updated_at: now,
        __v: 0,
      });
      return { categoryId, itemId };
    },
    async openOrder(restaurantId, actorId, session) {
      const [order] = await db.model<Order>(Order.name).create(
        [
          {
            restaurant_id: new Types.ObjectId(restaurantId),
            order_number: `T-${randomUUID().slice(0, 12)}`,
            order_type: 'takeaway',
            source: 'pos',
            created_by_user_id: actorId,
            request_id: randomUUID(),
            request_fingerprint: 'a'.repeat(64),
            status: 'confirmed',
            items: [
              {
                menu_item_id: new Types.ObjectId(),
                item_name: 'Snapshot dish',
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
    async clearIpQuotas() {
      for (const name of ['global', 'auth-send', 'auth-login']) {
        const key = `omnidine:throttle:${name}:${createHash('sha256').update(`${name}:ip:127.0.0.1`).digest('hex')}`;
        await redis.client.del(key, `${key}:block`);
      }
    },
    async close() {
      try {
        const restaurants = await db
          .collection<{ _id: Types.ObjectId; owner_id: Types.ObjectId }>('restaurants')
          .find({ owner_id: { $in: ownUserIds } })
          .toArray();
        const ids = restaurants.map((restaurant) => restaurant._id);
        for (const collection of ['orders', 'menu_items', 'menu_categories', 'tables'])
          await db.collection(collection).deleteMany({ restaurant_id: { $in: ids } });
        await db.collection('staff').deleteMany({
          $or: [{ restaurant_id: { $in: ids } }, { user_id: { $in: ownUserIds } }],
        });
        await db.collection('restaurants').deleteMany({ _id: { $in: ids } });
        await db.collection('user_sessions').deleteMany({ user_id: { $in: ownUserIds } });
        await db.collection('users').deleteMany({ _id: { $in: ownUserIds } });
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
