import type { NestExpressApplication } from '@nestjs/platform-express';
import { getConnectionToken } from '@nestjs/mongoose';
import { Server } from 'node:http';
import { randomUUID, createHash } from 'node:crypto';
import { setTimeout } from 'node:timers/promises';
import type { Connection } from 'mongoose';
import { loadLocalEnvironment } from '../../scripts/local-environment';
import { RedisService } from 'src/infrastructure/redis/redis.service';
import { UserRepository } from 'src/modules/users/persistence/user.repository';
import type { UserRecord } from 'src/modules/users/persistence/user.schema';
import { User } from 'src/modules/users/persistence/user.schema';
import { UserSession } from 'src/modules/auth/persistence/user-session.schema';
import { AUTH_POLICY } from 'src/modules/auth/auth.constants';
import { hash } from 'bcrypt';
import { Test } from '@nestjs/testing';
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR, APP_PIPE } from '@nestjs/core';
import { json } from 'express';
import * as cookieParser from 'cookie-parser';
import { AuthModule } from 'src/modules/auth/auth.module';
import { UsersModule } from 'src/modules/users/users.module';
import { AppConfigModule } from 'src/config/config.module';
import { LoggingModule } from 'src/infrastructure/logging/logging.module';
import { ThrottlingModule } from 'src/infrastructure/throttling/throttling.module';
import { IpThrottleGuard } from 'src/infrastructure/throttling/ip-throttle.guard';
import { AccountSessionGuard } from 'src/modules/auth/guards/account-session.guard';
import { SystemRoleGuard } from 'src/modules/auth/guards/system-role.guard';
import { ApiExceptionFilter } from 'src/infrastructure/http/filters/api-exception.filter';
import { ResponseEnvelopeInterceptor } from 'src/infrastructure/http/interceptors/response-envelope.interceptor';
import { CorrelationIdMiddleware } from 'src/infrastructure/http/middleware/correlation-id.middleware';
import { createValidationPipe } from 'src/infrastructure/http/pipes/strict-validation.pipe';
import { Controller, Get } from '@nestjs/common';
import { SystemRoles } from 'src/modules/auth/decorators/system-roles.decorator';

@Controller('auth-test')
class AuthTestController {
  @Get('admin')
  @SystemRoles('admin')
  admin(): { allowed: true } {
    return { allowed: true };
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
export function record(value: unknown): Record<string, unknown> {
  if (!isRecord(value)) throw new Error('Expected object response');
  return value;
}
export function string(value: unknown): string {
  if (typeof value !== 'string') throw new Error('Expected string response');
  return value;
}
export interface AuthHttpResult {
  status: number;
  body: Record<string, unknown>;
  data: Record<string, unknown>;
  cookie: string | null;
  retryAfter: string | null;
}
export interface AuthTestApp {
  app: NestExpressApplication;
  db: Connection;
  redis: RedisService;
  origin: string;
  inbox: string;
  request(
    path: string,
    body?: unknown,
    options?: {
      method?: string;
      token?: string;
      cookie?: string;
      origin?: string | null;
      requestedWith?: string | null;
    },
  ): Promise<AuthHttpResult>;
  fixture(status?: 'active' | 'pending' | 'inactive'): Promise<UserRecord>;
  otp(email: string): Promise<string>;
  clearIpQuotas(): Promise<void>;
  close(): Promise<void>;
}

export async function authTestApp(): Promise<AuthTestApp> {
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
    controllers: [AuthTestController],
    imports: [AppConfigModule, LoggingModule, ThrottlingModule, AuthModule, UsersModule],
    providers: [
      CorrelationIdMiddleware,
      { provide: APP_GUARD, useExisting: IpThrottleGuard },
      { provide: APP_GUARD, useExisting: AccountSessionGuard },
      { provide: APP_GUARD, useExisting: SystemRoleGuard },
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
  await db.model(User.name).createIndexes();
  await db.model(UserSession.name).createIndexes();
  const ownEmails: string[] = [];
  const passwordHash = await hash('Password 123!', AUTH_POLICY.bcryptCost);
  const findMail = async (email: string): Promise<string[]> => {
    const response = await fetch(
      `${environment.inboxUrl}/api/v1/search?query=${encodeURIComponent(`to:${email}`)}`,
      { signal: AbortSignal.timeout(3000) },
    );
    const result = record(await response.json());
    if (!Array.isArray(result.messages)) throw new Error('Expected inbox messages');
    return result.messages.map((message: unknown) => string(record(message).ID));
  };
  return {
    app,
    db,
    redis,
    origin,
    inbox: environment.inboxUrl,
    async request(path, body, options = {}) {
      if (
        ['/auths/register', '/auths/forgot-password', '/auths/resend-otp'].includes(path) &&
        isRecord(body) &&
        typeof body.email === 'string'
      )
        ownEmails.push(body.email.trim().toLowerCase());
      const response = await fetch(url + path, {
        method: options.method ?? (body === undefined ? 'GET' : 'POST'),
        headers: {
          Connection: 'close',
          'Content-Type': 'application/json',
          ...(options.origin === null ? {} : { Origin: options.origin ?? origin }),
          ...(options.requestedWith === null
            ? {}
            : { 'X-Requested-With': options.requestedWith ?? 'OmniDine' }),
          ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}),
          ...(options.cookie ? { Cookie: options.cookie } : {}),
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
    },
    async fixture(status = 'active') {
      const email = `auth-${randomUUID()}@omnidine.test`;
      ownEmails.push(email);
      const repository = app.get(UserRepository);
      const user = await repository.createPending({ email, passwordHash, fullName: 'Auth User' });
      if (status !== 'pending')
        await db
          .collection<User>('users')
          .updateOne({ _id: user._id }, { $set: { status, email_verified_at: new Date() } });
      return { ...user, status, email_verified_at: status === 'pending' ? null : new Date() };
    },
    async otp(email) {
      ownEmails.push(email);
      const deadline = Date.now() + 10_000;
      while (Date.now() < deadline) {
        const ids = await findMail(email);
        const id = ids[0];
        if (id) {
          const response = await fetch(`${environment.inboxUrl}/api/v1/message/${id}`, {
            signal: AbortSignal.timeout(3000),
          });
          const mail = record(await response.json());
          const html = string(mail.HTML);
          const match = /\b(\d{6})\b/u.exec(html);
          if (match?.[1]) return match[1];
        }
        await setTimeout(30);
      }
      throw new Error('Auth email delivery deadline exceeded');
    },
    async clearIpQuotas() {
      // The suite is serialized and deletes only its loopback technical counters, never a DB/keyspace.
      for (const name of ['global', 'auth-send', 'auth-login']) {
        const key = `omnidine:throttle:${name}:${createHash('sha256').update(`${name}:ip:127.0.0.1`).digest('hex')}`;
        await redis.client.del(key, `${key}:block`);
      }
    },
    async close() {
      try {
        const users = await db
          .collection<User>('users')
          .find({ email: { $in: ownEmails } })
          .toArray();
        const ids = users.map((user) => user._id);
        await db.collection('user_sessions').deleteMany({ user_id: { $in: ids } });
        await db.collection('users').deleteMany({ _id: { $in: ids } });
        for (const email of new Set(ownEmails)) {
          const ids = await findMail(email);
          if (ids.length)
            await fetch(`${environment.inboxUrl}/api/v1/messages`, {
              method: 'DELETE',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ IDs: ids }),
              signal: AbortSignal.timeout(3000),
            });
          const digest = createHash('sha256').update(email).digest('hex');
          for (const purpose of ['email_verification', 'password_reset']) {
            const prefix = `omnidine:test:auth:${purpose}:`;
            const challengeId = await redis.client.get(`${prefix}current:${digest}`);
            if (challengeId) {
              const raw = await redis.client.get(`${prefix}challenge:${challengeId}`);
              if (raw) {
                const key = record(JSON.parse(raw)).sessionKey;
                if (typeof key === 'string') await redis.client.del(key);
              }
              await redis.client.del(`${prefix}challenge:${challengeId}`);
            }
            await redis.client.del(`${prefix}current:${digest}`, `${prefix}cooldown:${digest}`);
          }
          await redis.client.del(
            `omnidine:throttle:auth:test:send:email:${digest}`,
            `omnidine:throttle:auth:test:login:email:${digest}`,
          );
        }
      } finally {
        await app.close();
      }
    },
  };
}
