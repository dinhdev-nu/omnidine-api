import { randomUUID } from 'node:crypto';
import { Types } from 'mongoose';
import { JwtService } from '@nestjs/jwt';
import { AppConfigService } from 'src/config/config.service';
import { AuthTokenService } from 'src/modules/auth/auth-token.service';
import { AuthService } from 'src/modules/auth/auth.service';
import { UsersService } from 'src/modules/users/users.service';
import { UserRepository } from 'src/modules/users/persistence/user.repository';
import { User } from 'src/modules/users/persistence/user.schema';
import { UserSession } from 'src/modules/auth/persistence/user-session.schema';
import { UserSessionRepository } from 'src/modules/auth/persistence/user-session.repository';
import { EmailVerificationStore } from 'src/modules/auth/challenges/email-verification.store';
import { PasswordResetStore } from 'src/modules/auth/challenges/password-reset.store';
import { authTestApp, string } from '../../helpers/auth-test-app';
import type { AuthTestApp, AuthHttpResult } from '../../helpers/auth-test-app';

const PASSWORD = 'Password 123!';
function token(result: AuthHttpResult): string {
  return string(result.data.access_token);
}
function cookie(result: AuthHttpResult): string {
  if (!result.cookie) throw new Error('Expected refresh cookie');
  return result.cookie.split(';')[0];
}
function gate(): {
  reached: Promise<void>;
  wait: Promise<void>;
  arrive: () => void;
  release: () => void;
} {
  let arrive = (): void => undefined;
  let release = (): void => undefined;
  return {
    reached: new Promise<void>((resolve) => {
      arrive = resolve;
    }),
    wait: new Promise<void>((resolve) => {
      release = resolve;
    }),
    arrive: () => arrive(),
    release: () => release(),
  };
}

describe('Users and Auth through real HTTP, Mongo transactions, Redis and inbox', () => {
  let state: AuthTestApp;
  beforeAll(async () => {
    state = await authTestApp();
  }, 30_000);
  beforeEach(async () => {
    await state.clearIpQuotas();
  });
  afterEach(() => jest.restoreAllMocks());
  afterAll(async () => {
    if (state) await state.close();
  });

  async function login(email: string, remember_me = false): Promise<AuthHttpResult> {
    const result = await state.request('/auths/login', { email, password: PASSWORD, remember_me });
    expect(result.status).toBe(200);
    return result;
  }
  async function resetGrant(email: string): Promise<string> {
    const response = await state.request('/auths/forgot-password', { email });
    expect(response.status).toBe(202);
    const verified = await state.request('/auths/reset-password/verify-otp', {
      session_token: response.data.reset_session_token,
      otp: await state.otp(email),
    });
    expect(verified.status).toBe(200);
    return string(verified.data.reset_grant);
  }

  it('registers a normalized pending user, rejects duplicate/forbidden/byte-overflow input and verifies through delivered email without a session', async () => {
    const email = `signup-${randomUUID()}@omnidine.test`;
    const result = await state.request('/auths/register', {
      email: ` ${email.toUpperCase()} `,
      password: PASSWORD,
      full_name: 'New Owner',
    });
    expect(result.status).toBe(201);
    expect(result.data).toEqual({ email, verification_required: true });
    expect(result.cookie).toBeNull();
    const user = await state.app.get(UserRepository).findByEmail(email);
    expect(user).toMatchObject({ status: 'pending', email_verified_at: null });
    expect(user).not.toHaveProperty('password_hash');
    expect(
      (
        await state.request('/auths/register', {
          email,
          password: PASSWORD,
          full_name: 'Duplicate',
        })
      ).status,
    ).toBe(409);
    for (const input of [{ role: 'admin' }, { password: 'é'.repeat(40) }, { full_name: '' }]) {
      expect(
        (
          await state.request('/auths/register', {
            email,
            password: PASSWORD,
            full_name: 'Bad',
            ...input,
          })
        ).status,
      ).toBe(400);
    }
    const otp = await state.otp(email);
    const verified = await state.request('/auths/verify-otp', { email, otp });
    expect(verified.status).toBe(200);
    expect(verified.cookie).toBeNull();
    expect((await state.request('/auths/verify-otp', { email, otp })).status).toBe(400);
    const active = await state.app.get(UserRepository).findByEmail(email);
    expect(active?.status).toBe('active');
    expect(active?.email_verified_at).toBeInstanceOf(Date);
    expect(
      await state.db.collection('user_sessions').countDocuments({ user_id: active?._id }),
    ).toBe(0);
  });

  it.each([
    ['astral characters', '😀'.repeat(120)],
    ['variation selectors', `${'a'.repeat(119)}\uFE0F`],
  ])('registers names at the OpenAPI character limit with %s', async (_kind, fullName) => {
    const email = `unicode-${randomUUID()}@omnidine.test`;
    const registered = await state.request('/auths/register', {
      email,
      password: PASSWORD,
      full_name: ` ${fullName} `,
    });
    expect(registered.status).toBe(201);
    expect((await state.app.get(UserRepository).findByEmail(email))?.full_name).toBe(fullName);
    const overflowEmail = `overflow-${randomUUID()}@omnidine.test`;
    const rejected = await state.request('/auths/register', {
      email: overflowEmail,
      password: PASSWORD,
      full_name: `${fullName}x`,
    });
    expect(rejected.status).toBe(400);
    expect(await state.app.get(UserRepository).findByEmail(overflowEmail)).toBeNull();
  });

  it.each([
    ['astral characters', '😀'.repeat(120), '😀'.repeat(30)],
    ['variation selectors', `${'a'.repeat(119)}\uFE0E`, `${'b'.repeat(29)}\uFE0F`],
  ])(
    'persists Unicode profile limits and rejects overflow atomically with %s',
    async (_kind, fullName, phone) => {
      const user = await state.fixture();
      const signedIn = await login(user.email);
      const options = { method: 'PATCH', token: token(signedIn) };
      const originalFinding = await state.request(
        '/users/me',
        {
          full_name: '😀'.repeat(61),
          phone: '😀'.repeat(16),
        },
        options,
      );
      expect(originalFinding.status).toBe(200);
      const updated = await state.request(
        '/users/me',
        { full_name: ` ${fullName} `, phone },
        options,
      );
      expect(updated.status).toBe(200);
      expect(updated.data).toMatchObject({ full_name: fullName, phone });
      for (const invalid of [
        { full_name: 'Should not be saved', phone: `${phone}x` },
        { full_name: `${fullName}x`, phone: 'Should not be saved' },
      ]) {
        expect((await state.request('/users/me', invalid, options)).status).toBe(400);
        expect(await state.app.get(UserRepository).findById(user._id)).toMatchObject({
          full_name: fullName,
          phone,
        });
      }
      expect((await state.request('/users/me', { phone: null }, options)).data).toMatchObject({
        full_name: fullName,
        phone: null,
      });
    },
  );

  it.each([false, true])(
    'creates the exact absolute lifetime remember_me=%s and rotates same sid without extending it',
    async (remember) => {
      const user = await state.fixture();
      const result = await login(user.email, remember);
      expect(Object.keys(result.data).sort()).toEqual([
        'access_token',
        'expires_in',
        'session_expires_at',
        'token_type',
        'user',
      ]);
      expect(result.cookie).toContain('HttpOnly');
      expect(result.cookie).toContain('SameSite=Lax');
      expect(result.cookie).toContain('Path=/auths');
      expect(result.cookie).not.toContain('Domain=');
      const claims = state.app.get(AuthTokenService).verify(token(result), 'access');
      const refresh = state.app
        .get(AuthTokenService)
        .verify(cookie(result).split('=')[1], 'refresh');
      expect(refresh.exp - refresh.iat).toBe(remember ? 604800 : 86400);
      expect(claims.exp - claims.iat).toBeLessThanOrEqual(900);
      const rotated = await state.request('/auths/refresh-token', {}, { cookie: cookie(result) });
      expect(rotated.status).toBe(200);
      const rotatedClaims = state.app
        .get(AuthTokenService)
        .verify(cookie(rotated).split('=')[1], 'refresh');
      expect(rotatedClaims.sid).toBe(refresh.sid);
      expect(rotatedClaims.jti).not.toBe(refresh.jti);
      expect(rotatedClaims.exp).toBe(refresh.exp);
      expect(rotated.data.session_expires_at).toBe(result.data.session_expires_at);
      const stale = await state.request('/auths/refresh-token', {}, { cookie: cookie(result) });
      expect(stale.status).toBe(409);
      expect(stale.body.details).toEqual({ reason: 'REFRESH_CONFLICT' });
      expect(stale.cookie).toBeNull();
      expect((await state.request('/users/me', undefined, { token: token(rotated) })).status).toBe(
        200,
      );
    },
  );

  it('rejects unknown query parameters on every Auth and self-profile operation before running a use case', async () => {
    const user = await state.fixture();
    const signedIn = await login(user.email);
    const auth = state.app.get(AuthService);
    const users = state.app.get(UsersService);
    const calls = [
      ...(
        [
          'register',
          'verifyEmail',
          'resendVerification',
          'login',
          'refresh',
          'logout',
          'changePassword',
          'forgotPassword',
          'verifyReset',
          'resetPassword',
        ] as const
      ).map((method) => jest.spyOn(auth, method)),
      jest.spyOn(users, 'getProfile'),
      jest.spyOn(users, 'updateProfile'),
    ];
    const cases: { path: string; method: 'GET' | 'POST' | 'PATCH'; body?: unknown }[] = [
      {
        path: '/auths/register',
        method: 'POST',
        body: { email: user.email, password: PASSWORD, full_name: 'New User' },
      },
      {
        path: '/auths/verify-otp',
        method: 'POST',
        body: { email: user.email, otp: '123456' },
      },
      { path: '/auths/resend-otp', method: 'POST', body: { email: user.email } },
      {
        path: '/auths/login',
        method: 'POST',
        body: { email: user.email, password: PASSWORD },
      },
      { path: '/auths/refresh-token', method: 'POST', body: {} },
      { path: '/auths/logout', method: 'POST', body: {} },
      {
        path: '/auths/change-password',
        method: 'POST',
        body: { current_password: PASSWORD, new_password: 'Replacement123!' },
      },
      { path: '/auths/forgot-password', method: 'POST', body: { email: user.email } },
      {
        path: '/auths/reset-password/verify-otp',
        method: 'POST',
        body: { session_token: 'a'.repeat(64), otp: '123456' },
      },
      {
        path: '/auths/reset-password',
        method: 'POST',
        body: { reset_grant: 'a'.repeat(64), new_password: 'Replacement123!' },
      },
      { path: '/users/me', method: 'GET' },
      { path: '/users/me', method: 'PATCH', body: { full_name: 'Changed' } },
    ];
    for (const operation of cases) {
      const result = await state.request(`${operation.path}?unexpected=1`, operation.body, {
        method: operation.method,
        token: token(signedIn),
        cookie: cookie(signedIn),
      });
      expect(result.status).toBe(400);
      expect(result.body).toMatchObject({
        errorCode: 'VALIDATION_001',
        details: { reason: 'INVALID_PAYLOAD' },
      });
      expect(result.cookie).toBeNull();
    }
    for (const call of calls) expect(call).not.toHaveBeenCalled();
    jest.restoreAllMocks();
    const rotated = await state.request('/auths/refresh-token', {}, { cookie: cookie(signedIn) });
    expect(rotated.status).toBe(200);
    expect(
      (await state.request('/users/me', undefined, { token: token(rotated) })).data,
    ).toMatchObject({
      full_name: user.full_name,
      phone: null,
    });
  });

  it('allows only one concurrent refresh and preserves the winning session and cookie', async () => {
    const user = await state.fixture();
    const signedIn = await login(user.email);
    const results = await Promise.all([
      state.request('/auths/refresh-token', {}, { cookie: cookie(signedIn) }),
      state.request('/auths/refresh-token', {}, { cookie: cookie(signedIn) }),
    ]);
    expect(results.map((result) => result.status).sort()).toEqual([200, 409]);
    expect(results.find((result) => result.status === 409)?.cookie).toBeNull();
    expect(
      await state.db
        .collection('user_sessions')
        .countDocuments({ user_id: user._id, is_revoked: false }),
    ).toBe(1);
  });

  it('uses the public proxy cookie path and Secure consistently when setting and clearing cookies', async () => {
    const config = state.app.get(AppConfigService).jwt;
    const previous = {
      publicAuthPrefix: config.publicAuthPrefix,
      cookieSecure: config.cookieSecure,
    };
    try {
      config.publicAuthPrefix = '/api/auths';
      config.cookieSecure = true;
      const user = await state.fixture();
      const signedIn = await login(user.email);
      const out = await state.request('/auths/logout', {}, { cookie: cookie(signedIn) });
      for (const response of [signedIn, out]) {
        expect(response.cookie).toContain('Path=/api/auths');
        expect(response.cookie).toContain('Secure');
        expect(response.cookie).toContain('HttpOnly');
        expect(response.cookie).not.toContain('Domain=');
      }
    } finally {
      Object.assign(config, previous);
    }
  });

  it('rejects missing/wrong Origin/header for cookie operations and logs out without a valid access token', async () => {
    const user = await state.fixture();
    for (const options of [
      { origin: null },
      { origin: 'https://attacker.invalid' },
      { requestedWith: null },
    ]) {
      for (const path of ['login', 'refresh-token', 'logout']) {
        const response = await state.request(
          `/auths/${path}`,
          path === 'login' ? { email: user.email, password: PASSWORD } : {},
          options,
        );
        expect(response.status).toBe(403);
        expect(response.cookie).toBeNull();
      }
    }
    const signedIn = await login(user.email);
    for (const body of [null, { refresh_token: 'untrusted' }, []])
      expect(
        (await state.request('/auths/refresh-token', body, { cookie: cookie(signedIn) })).status,
      ).toBe(400);
    const out = await state.request('/auths/logout', {}, { cookie: cookie(signedIn) });
    expect(out.status).toBe(200);
    expect(out.cookie).toContain('Path=/auths');
    expect((await state.request('/users/me', undefined, { token: token(signedIn) })).status).toBe(
      401,
    );
    expect((await state.request('/auths/logout', {})).status).toBe(200);
    const invalid = await state.request('/auths/refresh-token', {}, { cookie: cookie(signedIn) });
    expect(invalid.status).toBe(401);
    expect(invalid.cookie).toBeNull();
  });

  it('checks current account/session and rejects missing sid, wrong token type, locked account and expired records', async () => {
    const user = await state.fixture();
    const result = await login(user.email);
    const claims = state.app.get(AuthTokenService).verify(token(result), 'access');
    const config = state.app.get(AppConfigService);
    const jwt = new JwtService();
    const noSid = jwt.sign(
      { sub: user._id.toHexString(), type: 'access' },
      { secret: config.jwt.accessSecret, issuer: config.jwt.issuer, expiresIn: 900 },
    );
    expect((await state.request('/users/me', undefined, { token: noSid })).status).toBe(401);
    expect(
      (await state.request('/users/me', undefined, { token: cookie(result).split('=')[1] })).status,
    ).toBe(401);
    await state.db
      .collection<User>('users')
      .updateOne({ _id: user._id }, { $set: { status: 'inactive' } });
    const locked = await state.request('/auths/refresh-token', {}, { cookie: cookie(result) });
    expect(locked.status).toBe(403);
    expect(locked.cookie).toBeNull();
    expect((await state.request('/users/me', undefined, { token: token(result) })).status).toBe(
      403,
    );
    await state.db
      .collection<User>('users')
      .updateOne({ _id: user._id }, { $set: { status: 'active' } });
    await state.db
      .collection<UserSession>('user_sessions')
      .updateOne(
        { _id: new Types.ObjectId(claims.sid) },
        { $set: { expires_at: new Date(Date.now() - 1000) } },
      );
    expect((await state.request('/users/me', undefined, { token: token(result) })).status).toBe(
      401,
    );
    for (const status of ['pending', 'inactive'] as const) {
      const other = await state.fixture(status);
      expect(
        (await state.request('/auths/login', { email: other.email, password: PASSWORD })).status,
      ).toBe(403);
    }
  });

  it('GET/PATCH me returns only the canonical self profile and distinguishes omitted phone from null', async () => {
    const user = await state.fixture();
    const auth = await login(user.email);
    const profile = await state.request('/users/me', undefined, { token: token(auth) });
    expect(Object.keys(profile.data).sort()).toEqual([
      'created_at',
      'email',
      'email_verified_at',
      'full_name',
      'id',
      'phone',
      'status',
      'system_role',
      'updated_at',
    ]);
    for (const input of [
      {},
      { full_name: null },
      { email: 'new@example.test' },
      { system_role: 'admin' },
      { avatar_url: 'url' },
      { password: 'Password123' },
    ]) {
      expect(
        (await state.request('/users/me', input, { method: 'PATCH', token: token(auth) })).status,
      ).toBe(400);
    }
    expect(
      (
        await state.request(
          '/users/me',
          { phone: '123', full_name: 'Updated' },
          { method: 'PATCH', token: token(auth) },
        )
      ).data,
    ).toMatchObject({ phone: '123', full_name: 'Updated' });
    expect(
      (
        await state.request(
          '/users/me',
          { full_name: 'Again' },
          { method: 'PATCH', token: token(auth) },
        )
      ).data.phone,
    ).toBe('123');
    expect(
      (await state.request('/users/me', { phone: null }, { method: 'PATCH', token: token(auth) }))
        .data.phone,
    ).toBeNull();
  });

  it('changes an untrimmed password and revokes every session including the current one', async () => {
    const user = await state.fixture();
    const first = await login(user.email);
    const second = await login(user.email);
    const changed = await state.request(
      '/auths/change-password',
      { current_password: PASSWORD, new_password: '  New password  ' },
      { token: token(first) },
    );
    expect(changed.status).toBe(200);
    expect(changed.cookie).toContain('Expires=Thu, 01 Jan 1970');
    for (const signedIn of [first, second])
      expect((await state.request('/users/me', undefined, { token: token(signedIn) })).status).toBe(
        401,
      );
    expect(
      (await state.request('/auths/login', { email: user.email, password: 'New password' })).status,
    ).toBe(401);
    expect(
      (await state.request('/auths/login', { email: user.email, password: '  New password  ' }))
        .status,
    ).toBe(200);
  });

  it('returns the same reset session shape for active, pending, unknown and locked accounts and never verifies decoys', async () => {
    for (const status of ['active', 'pending', 'inactive'] as const) {
      const user = await state.fixture(status);
      const result = await state.request('/auths/forgot-password', { email: user.email });
      expect(result.status).toBe(202);
      expect(Object.keys(result.data).sort()).toEqual(['expires_in', 'reset_session_token']);
      expect(result.cookie).toBeNull();
      if (status === 'inactive')
        expect(
          (
            await state.request('/auths/reset-password/verify-otp', {
              session_token: result.data.reset_session_token,
              otp: '123456',
            })
          ).status,
        ).toBe(400);
    }
    const unknown = await state.request('/auths/forgot-password', {
      email: `missing-${randomUUID()}@omnidine.test`,
    });
    expect(unknown.status).toBe(202);
    expect(Object.keys(unknown.data).sort()).toEqual(['expires_in', 'reset_session_token']);
    expect(
      (
        await state.request('/auths/reset-password/verify-otp', {
          session_token: unknown.data.reset_session_token,
          otp: '123456',
        })
      ).status,
    ).toBe(400);
  });

  it('consumes reset grants once, revokes all sessions and keeps pending accounts unverified', async () => {
    const active = await state.fixture();
    const pending = await state.fixture('pending');
    const signedIn = await login(active.email);
    for (const user of [active, pending]) {
      const grant = await resetGrant(user.email);
      const reset = await state.request('/auths/reset-password', {
        reset_grant: grant,
        new_password: 'Replacement123!',
      });
      expect(reset.status).toBe(200);
      expect(reset.cookie).toContain('Expires=Thu, 01 Jan 1970');
      expect(
        (
          await state.request('/auths/reset-password', {
            reset_grant: grant,
            new_password: 'Another123!',
          })
        ).status,
      ).toBe(400);
    }
    expect((await state.request('/users/me', undefined, { token: token(signedIn) })).status).toBe(
      401,
    );
    expect(await state.app.get(UserRepository).findById(pending._id)).toMatchObject({
      status: 'pending',
      email_verified_at: null,
    });
  });

  it('rejects OTP/grant issued before account lock and verify CAS never overwrites a committed lock', async () => {
    const pending = await state.fixture('pending');
    const store = state.app.get(EmailVerificationStore);
    const challenge = await store.issue({
      email: pending.email,
      userId: pending._id.toHexString(),
    });
    if (challenge.status !== 'issued' || !challenge.notification)
      throw new Error('Expected challenge');
    const repository = state.app.get(UserRepository);
    const original = new UserRepository(state.db.model<User>(User.name));
    const barrier = gate();
    jest.spyOn(repository, 'activatePending').mockImplementation(async (...args) => {
      barrier.arrive();
      await barrier.wait;
      return original.activatePending(...args);
    });
    const verifying = state.request('/auths/verify-otp', {
      email: pending.email,
      otp: challenge.notification.otp,
    });
    await barrier.reached;
    await state.db
      .collection<User>('users')
      .updateOne({ _id: pending._id }, { $set: { status: 'inactive' } });
    barrier.release();
    expect((await verifying).status).toBe(400);
    expect(await repository.findById(pending._id)).toMatchObject({
      status: 'inactive',
      email_verified_at: null,
    });
    const active = await state.fixture();
    const grant = await resetGrant(active.email);
    const old = await repository.findCredentialsById(active._id);
    await state.db
      .collection<User>('users')
      .updateOne({ _id: active._id }, { $set: { status: 'inactive' } });
    expect(
      (
        await state.request('/auths/reset-password', {
          reset_grant: grant,
          new_password: 'Locked123!',
        })
      ).status,
    ).toBe(403);
    expect((await repository.findCredentialsById(active._id))?.password_hash).toBe(
      old?.password_hash,
    );
  });

  it('rolls back password/session changes after consumed grant when Mongo fails, and requires recovery restart', async () => {
    const user = await state.fixture();
    const signedIn = await login(user.email);
    const repository = state.app.get(UserRepository);
    const old = await repository.findCredentialsById(user._id);
    const grant = await resetGrant(user.email);
    jest
      .spyOn(state.app.get(UserSessionRepository), 'revokeAll')
      .mockRejectedValueOnce(new Error('Injected transaction failure'));
    const result = await state.request('/auths/reset-password', {
      reset_grant: grant,
      new_password: 'RolledBack123!',
    });
    expect(result.status).toBe(503);
    expect(result.body.details).toEqual({ reason: 'RECOVERY_RESTART' });
    expect(result.cookie).toBeNull();
    expect((await repository.findCredentialsById(user._id))?.password_hash).toBe(
      old?.password_hash,
    );
    expect((await state.request('/users/me', undefined, { token: token(signedIn) })).status).toBe(
      200,
    );
    expect(
      (
        await state.request('/auths/reset-password', {
          reset_grant: grant,
          new_password: 'RolledBack123!',
        })
      ).status,
    ).toBe(400);
    const { digest } = await import('src/modules/auth/challenges/challenge.helpers');
    await state.redis.client.del(
      `omnidine:test:auth:password_reset:cooldown:${digest(user.email)}`,
    );
    const restarted = await state.app
      .get(PasswordResetStore)
      .issue({ email: user.email, userId: user._id.toHexString() });
    if (restarted.status !== 'issued' || !restarted.notification)
      throw new Error('Expected recovery restart');
    const verified = await state.request('/auths/reset-password/verify-otp', {
      session_token: restarted.sessionToken,
      otp: restarted.notification.otp,
    });
    expect(verified.status).toBe(200);
    expect(
      (
        await state.request('/auths/reset-password', {
          reset_grant: verified.data.reset_grant,
          new_password: 'Recovered123!',
        })
      ).status,
    ).toBe(200);
    expect((await state.request('/users/me', undefined, { token: token(signedIn) })).status).toBe(
      401,
    );
  });

  it('serializes two change-password requests verified against the same old hash', async () => {
    const user = await state.fixture();
    const signedIn = await login(user.email);
    const repository = state.app.get(UserRepository);
    const original = new UserRepository(state.db.model<User>(User.name));
    const barrier = gate();
    let readers = 0;
    jest.spyOn(repository, 'findCredentialsById').mockImplementation(async (...args) => {
      const result = await original.findCredentialsById(...args);
      if (++readers === 2) barrier.arrive();
      await barrier.wait;
      return result;
    });
    const first = state.request(
      '/auths/change-password',
      { current_password: PASSWORD, new_password: 'WinnerOne123!' },
      { token: token(signedIn) },
    );
    const second = state.request(
      '/auths/change-password',
      { current_password: PASSWORD, new_password: 'WinnerTwo123!' },
      { token: token(signedIn) },
    );
    await barrier.reached;
    barrier.release();
    const results = await Promise.all([first, second]);
    expect(results.map((result) => result.status).sort()).toEqual([200, 409]);
    expect(results.find((result) => result.status === 409)?.body.details).toEqual({
      reason: 'CREDENTIALS_CHANGED',
    });
    expect(
      await state.db
        .collection('user_sessions')
        .countDocuments({ user_id: user._id, is_revoked: false }),
    ).toBe(0);
  });

  it.each(['reset', 'change', 'lock'] as const)(
    'blocks login paused after password verification during %s',
    async (mutation) => {
      const user = await state.fixture();
      const grant = mutation === 'reset' ? await resetGrant(user.email) : null;
      const signedIn = mutation === 'change' ? await login(user.email) : null;
      const repository = state.app.get(UserRepository);
      const original = new UserRepository(state.db.model<User>(User.name));
      const barrier = gate();
      jest.spyOn(repository, 'touchForLogin').mockImplementation(async (...args) => {
        barrier.arrive();
        await barrier.wait;
        return original.touchForLogin(...args);
      });
      const signingIn = state.request('/auths/login', { email: user.email, password: PASSWORD });
      await barrier.reached;
      if (mutation === 'lock') {
        await state.db
          .collection<User>('users')
          .updateOne({ _id: user._id }, { $set: { status: 'inactive' } });
      } else if (signedIn) {
        expect(
          (
            await state.request(
              '/auths/change-password',
              { current_password: PASSWORD, new_password: 'Concurrent123!' },
              { token: token(signedIn) },
            )
          ).status,
        ).toBe(200);
      } else {
        expect(
          (
            await state.request('/auths/reset-password', {
              reset_grant: grant,
              new_password: 'Concurrent123!',
            })
          ).status,
        ).toBe(200);
      }
      barrier.release();
      expect((await signingIn).status).toBe(401);
      expect(
        await state.db
          .collection('user_sessions')
          .countDocuments({ user_id: user._id, is_revoked: false }),
      ).toBe(0);
    },
  );

  it('reads the current system role from Mongo instead of keeping authority in the token', async () => {
    const user = await state.fixture();
    const signedIn = await login(user.email);
    const options = { token: token(signedIn) };
    expect((await state.request('/auth-test/admin', undefined, options)).status).toBe(403);
    await state.db
      .collection<User>('users')
      .updateOne({ _id: user._id }, { $set: { system_role: 'admin' } });
    expect((await state.request('/auth-test/admin', undefined, options)).status).toBe(200);
    await state.db
      .collection<User>('users')
      .updateOne({ _id: user._id }, { $set: { system_role: 'user' } });
    expect((await state.request('/auth-test/admin', undefined, options)).status).toBe(403);
  });

  it('returns refresh dependency failure without changing the cookie or rotating the stored hash', async () => {
    const user = await state.fixture();
    const signedIn = await login(user.email);
    const repository = state.app.get(UserSessionRepository);
    jest
      .spyOn(repository, 'findActiveById')
      .mockRejectedValueOnce(new Error('Database unavailable'));
    const failed = await state.request('/auths/refresh-token', {}, { cookie: cookie(signedIn) });
    expect(failed.status).toBe(503);
    expect(failed.cookie).toBeNull();
    expect(
      (await state.request('/auths/refresh-token', {}, { cookie: cookie(signedIn) })).status,
    ).toBe(200);
  });

  it('does not issue a reset grant when the account is locked after forgot-password', async () => {
    const user = await state.fixture();
    const forgot = await state.request('/auths/forgot-password', { email: user.email });
    const otp = await state.otp(user.email);
    await state.db
      .collection<User>('users')
      .updateOne({ _id: user._id }, { $set: { status: 'inactive' } });
    const verified = await state.request('/auths/reset-password/verify-otp', {
      session_token: forgot.data.reset_session_token,
      otp,
    });
    expect(verified.status).toBe(400);
    expect(verified.data).not.toHaveProperty('reset_grant');
  });

  it('prevents an already verified change-password from overwriting a reset that commits first', async () => {
    const user = await state.fixture();
    const signedIn = await login(user.email);
    const grant = await resetGrant(user.email);
    const repository = state.app.get(UserRepository);
    const original = new UserRepository(state.db.model<User>(User.name));
    const barrier = gate();
    jest.spyOn(repository, 'changePasswordIfCurrent').mockImplementation(async (...args) => {
      barrier.arrive();
      await barrier.wait;
      return original.changePasswordIfCurrent(...args);
    });
    const changing = state.request(
      '/auths/change-password',
      { current_password: PASSWORD, new_password: 'LostChange123!' },
      { token: token(signedIn) },
    );
    await barrier.reached;
    expect(
      (
        await state.request('/auths/reset-password', {
          reset_grant: grant,
          new_password: 'WonReset123!',
        })
      ).status,
    ).toBe(200);
    barrier.release();
    const lost = await changing;
    expect(lost.status).toBe(409);
    expect(lost.body.details).toEqual({ reason: 'CREDENTIALS_CHANGED' });
    expect(
      (await state.request('/auths/login', { email: user.email, password: 'WonReset123!' })).status,
    ).toBe(200);
    expect((await state.request('/users/me', undefined, { token: token(signedIn) })).status).toBe(
      401,
    );
  });

  it('has real unique/TTL indexes before concurrent signup and hides session token hashes', async () => {
    const indexes = await state.db.collection('user_sessions').indexes();
    expect(indexes).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ key: { token_hash: 1 }, unique: true }),
        expect.objectContaining({ key: { expires_at: 1 }, expireAfterSeconds: 0 }),
      ]),
    );
    const email = `race-${randomUUID()}@omnidine.test`;
    const results = await Promise.all(
      [email, email.toUpperCase()].map((value) =>
        state.request('/auths/register', { email: value, password: PASSWORD, full_name: 'Race' }),
      ),
    );
    expect(results.map((result) => result.status).sort()).toEqual([201, 409]);
    expect(await state.db.collection('users').countDocuments({ email })).toBe(1);
    const user = await state.fixture();
    const signedIn = await login(user.email);
    const claims = state.app.get(AuthTokenService).verify(token(signedIn), 'access');
    const sessionId = new Types.ObjectId(claims.sid);
    const session = await state.app
      .get(UserSessionRepository)
      .findActiveById(sessionId, user._id, new Date());
    expect(session).toMatchObject({ _id: sessionId, user_id: user._id });
    expect(session).not.toHaveProperty('token_hash');
  });

  it('enforces per-email login/send quotas with positive Retry-After seconds', async () => {
    const user = await state.fixture();
    for (let attempt = 0; attempt < 10; attempt++) {
      expect(
        (await state.request('/auths/login', { email: user.email, password: 'Wrong123!' })).status,
      ).toBe(401);
    }
    const loginBlocked = await state.request('/auths/login', {
      email: user.email,
      password: PASSWORD,
    });
    expect(loginBlocked.status).toBe(429);
    expect(Number(loginBlocked.retryAfter)).toBeGreaterThan(0);
    const { digest } = await import('src/modules/auth/challenges/challenge.helpers');
    for (let attempt = 0; attempt < 3; attempt++) {
      await state.redis.client.del(
        `omnidine:test:auth:password_reset:cooldown:${digest(user.email)}`,
      );
      expect((await state.request('/auths/forgot-password', { email: user.email })).status).toBe(
        202,
      );
    }
    const sendBlocked = await state.request('/auths/forgot-password', { email: user.email });
    expect(sendBlocked.status).toBe(429);
    expect(Number(sendBlocked.retryAfter)).toBeGreaterThan(0);
  });

  it('delivers a verification code on resend without opening a session', async () => {
    const { email } = await state.fixture('pending');
    const sent = await state.request('/auths/resend-otp', { email });
    expect(sent.status).toBe(202);
    expect(sent.cookie).toBeNull();
    const verified = await state.request('/auths/verify-otp', {
      email,
      otp: await state.otp(email),
    });
    expect(verified.status).toBe(200);
    expect(verified.cookie).toBeNull();
    expect((await state.app.get(UserRepository).findByEmail(email))?.status).toBe('active');
  }, 15_000);

  it('enforces cooldown, invalidates old codes on resend and consumes attempts atomically', async () => {
    const user = await state.fixture('pending');
    const store = state.app.get(EmailVerificationStore);
    const first = await store.issue({ email: user.email, userId: user._id.toHexString() });
    if (first.status !== 'issued' || !first.notification) throw new Error('Expected challenge');
    expect((await state.request('/auths/resend-otp', { email: user.email })).status).toBe(429);
    const { digest } = await import('src/modules/auth/challenges/challenge.helpers');
    await state.redis.client.del(
      `omnidine:test:auth:email_verification:cooldown:${digest(user.email)}`,
    );
    const second = await store.issue({ email: user.email, userId: user._id.toHexString() });
    if (second.status !== 'issued' || !second.notification)
      throw new Error('Expected rotated challenge');
    expect(await store.isCurrent(first.notification)).toBe(false);
    expect(await store.isCurrent(second.notification)).toBe(true);
    const wrong = second.notification.otp === '000000' ? '999999' : '000000';
    const attempts = await Promise.all(
      Array.from({ length: 5 }, () => store.consume({ email: user.email, otp: wrong })),
    );
    expect(attempts.filter((result) => result.status === 'invalid')).toHaveLength(4);
    expect(attempts.filter((result) => result.status === 'attempts_exceeded')).toHaveLength(1);
    expect((await store.consume({ email: user.email, otp: second.notification.otp })).status).toBe(
      'expired',
    );
    const reset = await state.app
      .get(PasswordResetStore)
      .issue({ email: user.email, userId: user._id.toHexString() });
    if (reset.status !== 'issued' || !reset.notification)
      throw new Error('Expected reset challenge');
    expect((await store.consume({ email: user.email, otp: reset.notification.otp })).status).toBe(
      'expired',
    );
  });
});
