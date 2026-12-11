import { Types } from 'mongoose';
import { randomUUID } from 'node:crypto';
import { AppConfigService } from 'src/config/config.service';
import { EmailVerificationStore } from 'src/modules/auth/challenges/email-verification.store';
import { PasswordResetStore } from 'src/modules/auth/challenges/password-reset.store';
import { challengePrefix, digest } from 'src/modules/auth/challenges/challenge.helpers';
import { UserSessionRepository } from 'src/modules/auth/persistence/user-session.repository';
import { UserRepository } from 'src/modules/users/persistence/user.repository';
import { record, string } from '../../helpers/auth-test-app';
import { rows } from '../../helpers/catalog-test-app';
import { orderItems, version } from '../../helpers/order-test-app';
import { paymentTestApp } from '../../helpers/payment-test-app';
import type { PaymentTestApp } from '../../helpers/payment-test-app';
import { gate } from '../../helpers/tenant-test-app';
import type { TenantActor } from '../../helpers/tenant-test-app';

describe('Admin metadata and account/platform lifecycle through HTTP', () => {
  let state: PaymentTestApp;
  const ownRedisKeys: string[] = [];
  beforeAll(async () => {
    state = await paymentTestApp();
  }, 30_000);
  beforeEach(async () => state.clearIpQuotas());
  afterEach(async () => {
    jest.restoreAllMocks();
    if (ownRedisKeys.length) await state.redis.client.del(...ownRedisKeys.splice(0));
  });
  afterAll(async () => {
    if (state) await state.close();
  });

  async function status(
    admin: TenantActor,
    user: TenantActor,
    action: 'lock' | 'unlock',
    reason = 'Account review',
  ) {
    return state.request(
      '/admin/users/' + user.id.toHexString() + '/status',
      { action, reason },
      { method: 'PATCH', token: admin.token },
    );
  }

  it('exposes only paged contract metadata to Admin and treats search as literal text', async () => {
    const admin = await state.fixture({ systemRole: 'admin' });
    const first = await state.fixture();
    const second = await state.fixture();
    const marker = randomUUID();
    for (const [actor, name] of [
      [first, 'First'],
      [second, 'Second'],
    ] as const)
      expect(
        (
          await state.request(
            '/users/me',
            { full_name: marker + ' [' + name + ']' },
            { method: 'PATCH', token: actor.token },
          )
        ).status,
      ).toBe(200);
    const path = '/admin/users?q=' + encodeURIComponent(marker + ' [') + '&status=active&limit=1';
    const page = await state.request(path, undefined, { token: admin.token });
    const next = await state.request(path + '&page=2', undefined, { token: admin.token });
    expect(page.status).toBe(200);
    expect(page.data.pagination).toMatchObject({ total: 2, total_pages: 2 });
    expect([...rows(page.data), ...rows(next.data)].map((user) => user.id)).toEqual([
      second.id.toHexString(),
      first.id.toHexString(),
    ]);
    expect(Object.keys(rows(page.data)[0]).sort()).toEqual(
      [
        'id',
        'email',
        'full_name',
        'phone',
        'system_role',
        'status',
        'email_verified_at',
        'created_at',
        'updated_at',
        'status_reason',
        'status_changed_at',
        'status_changed_by_user_id',
      ].sort(),
    );
    const restaurant = await state.restaurant(first, { name: marker + ' [Restaurant]' });
    const listed = await state.request(
      '/admin/restaurants?owner_id=' +
        first.id.toHexString() +
        '&platform_status=active&q=' +
        encodeURIComponent(marker + ' [') +
        '&limit=1',
      undefined,
      { token: admin.token },
    );
    expect(listed.status).toBe(200);
    expect(rows(listed.data).map((row) => row.id)).toEqual([restaurant.id]);
    for (const field of ['logo_public_id', 'orders', 'payments', 'staff', '__v'])
      expect(rows(listed.data)[0]).not.toHaveProperty(field);
    expect((await state.request('/admin/users', undefined, { token: first.token })).status).toBe(
      403,
    );
    expect(
      (await state.request('/admin/restaurants', undefined, { token: first.token })).status,
    ).toBe(403);
    expect((await state.request('/admin/users')).status).toBe(401);
    expect(
      (
        await state.request('/restaurants/' + string(restaurant.id) + '/orders', undefined, {
          token: admin.token,
        })
      ).status,
    ).toBe(404);
  });

  it('locks and revokes all sessions atomically, preserves other actors, and unlocks without restoring sessions', async () => {
    const admin = await state.fixture({ systemRole: 'admin' });
    const owner = await state.fixture();
    const staff = await state.fixture();
    const restaurant = await state.restaurant(owner);
    const restaurantId = string(restaurant.id);
    await state.staff(owner, restaurantId, staff);
    const anotherLogin = await state.request('/auths/login', {
      email: owner.email,
      password: 'Password 123!',
    });
    expect(anotherLogin.status).toBe(200);
    const scope = { _id: new Types.ObjectId(restaurantId) };
    const membershipScope = { restaurant_id: scope._id, user_id: staff.id };
    const beforeRestaurant = await state.db.collection('restaurants').findOne(scope);
    const beforeStaff = await state.db.collection('staff').findOne(membershipScope);
    const sessions = await state.db
      .collection('user_sessions')
      .find({ user_id: owner.id })
      .toArray();
    expect(sessions.length).toBeGreaterThanOrEqual(2);
    const reason = '😀'.repeat(500);
    const locked = await status(admin, owner, 'lock', reason);
    expect(locked.status).toBe(200);
    expect(locked.data).toMatchObject({
      status: 'inactive',
      status_reason: reason,
      status_changed_by_user_id: admin.id.toHexString(),
    });
    expect(typeof locked.data.status_changed_at).toBe('string');
    expect(
      await state.db
        .collection('user_sessions')
        .countDocuments({ user_id: owner.id, is_revoked: false }),
    ).toBe(0);
    for (const token of [owner.token, string(anotherLogin.data.access_token)])
      expect((await state.request('/users/me', undefined, { token })).status).toBe(401);
    expect(
      (await state.request('/auths/login', { email: owner.email, password: 'Password 123!' }))
        .status,
    ).toBe(403);
    expect(await state.db.collection('restaurants').findOne(scope)).toEqual(beforeRestaurant);
    expect(await state.db.collection('staff').findOne(membershipScope)).toEqual(beforeStaff);
    expect(
      (
        await state.request('/restaurants/' + restaurantId + '/menu/items', undefined, {
          token: staff.token,
        })
      ).status,
    ).toBe(200);
    const unlocked = await status(admin, owner, 'unlock', 'Review complete');
    expect(unlocked.status).toBe(200);
    expect(unlocked.data.status).toBe('active');
    expect(unlocked.data.email_verified_at).toBe(locked.data.email_verified_at);
    expect(await state.db.collection('user_sessions').countDocuments({ user_id: owner.id })).toBe(
      sessions.length,
    );
    expect((await state.request('/users/me', undefined, { token: owner.token })).status).toBe(401);
    expect(
      (await state.request('/auths/login', { email: owner.email, password: 'Password 123!' }))
        .status,
    ).toBe(200);
  });

  it('forbids self/Admin status targets and unlocks unverified accounts only to pending', async () => {
    const admin = await state.fixture({ systemRole: 'admin' });
    const otherAdmin = await state.fixture({ systemRole: 'admin' });
    const pending = await state.fixture({ status: 'pending' });
    for (const target of [admin, otherAdmin])
      for (const action of ['lock', 'unlock'] as const)
        expect((await status(admin, target, action)).status).toBe(403);
    expect((await status(admin, pending, 'lock')).status).toBe(200);
    const unlocked = await status(admin, pending, 'unlock');
    expect(unlocked.status).toBe(200);
    expect(unlocked.data).toMatchObject({ status: 'pending', email_verified_at: null });
    expect(await state.db.collection('user_sessions').countDocuments({ user_id: pending.id })).toBe(
      0,
    );
    expect(
      (await state.request('/auths/login', { email: pending.email, password: 'Password 123!' }))
        .status,
    ).toBe(403);
    expect(
      (
        await state.request('/admin/users/' + pending.id.toHexString(), undefined, {
          method: 'DELETE',
          token: admin.token,
        })
      ).status,
    ).toBe(404);
  });

  it('rolls back account status/audit if revoking sessions fails', async () => {
    const admin = await state.fixture({ systemRole: 'admin' });
    const user = await state.fixture();
    const beforeUser = await state.db.collection('users').findOne({ _id: user.id });
    const beforeSessions = await state.db
      .collection('user_sessions')
      .find({ user_id: user.id })
      .toArray();
    jest
      .spyOn(state.app.get(UserSessionRepository), 'revokeAll')
      .mockRejectedValueOnce(new Error('Session revoke failed.'));
    expect((await status(admin, user, 'lock')).status).toBe(503);
    expect(await state.db.collection('users').findOne({ _id: user.id })).toEqual(beforeUser);
    expect(await state.db.collection('user_sessions').find({ user_id: user.id }).toArray()).toEqual(
      beforeSessions,
    );
    expect((await state.request('/users/me', undefined, { token: user.token })).status).toBe(200);
  });

  it('prevents an in-flight verification CAS from overwriting a committed Admin lock', async () => {
    const admin = await state.fixture({ systemRole: 'admin' });
    const pending = await state.fixture({ status: 'pending' });
    const challenge = await state.app
      .get(EmailVerificationStore)
      .issue({ email: pending.email, userId: pending.id.toHexString() });
    if (challenge.status !== 'issued' || !challenge.notification)
      throw new Error('Expected verification challenge.');
    const prefix = challengePrefix(state.app.get(AppConfigService), 'email_verification');
    ownRedisKeys.push(
      prefix + 'current:' + digest(pending.email),
      prefix + 'cooldown:' + digest(pending.email),
      prefix + 'challenge:' + challenge.notification.challengeId,
    );
    const users = state.app.get(UserRepository);
    const original = users.activatePending.bind(users);
    const barrier = gate();
    jest.spyOn(users, 'activatePending').mockImplementationOnce(async (...args) => {
      barrier.arrive();
      await barrier.wait;
      return original(...args);
    });
    const verifying = state.request('/auths/verify-otp', {
      email: pending.email,
      otp: challenge.notification.otp,
    });
    try {
      await barrier.reached;
      expect((await status(admin, pending, 'lock')).status).toBe(200);
    } finally {
      barrier.release();
    }
    expect((await verifying).status).toBe(400);
    expect(await users.findById(pending.id)).toMatchObject({
      status: 'inactive',
      email_verified_at: null,
    });
    expect(await state.db.collection('user_sessions').countDocuments({ user_id: pending.id })).toBe(
      0,
    );
  });

  it.each(['change', 'reset'] as const)(
    'prevents in-flight %s password writes from crossing an Admin lock',
    async (operation) => {
      const admin = await state.fixture({ systemRole: 'admin' });
      const user = await state.fixture();
      const users = state.app.get(UserRepository);
      const before = await users.findCredentialsById(user.id);
      if (!before) throw new Error('Expected credentials.');
      let resetGrant: string | undefined;
      if (operation === 'reset') {
        const issued = await state.app
          .get(PasswordResetStore)
          .issue({ email: user.email, userId: user.id.toHexString() });
        if (issued.status !== 'issued' || !issued.notification)
          throw new Error('Expected reset challenge.');
        const prefix = challengePrefix(state.app.get(AppConfigService), 'password_reset');
        ownRedisKeys.push(
          prefix + 'current:' + digest(user.email),
          prefix + 'cooldown:' + digest(user.email),
          prefix + 'challenge:' + issued.notification.challengeId,
          prefix + 'session:' + digest(issued.sessionToken),
        );
        const verified = await state.request('/auths/reset-password/verify-otp', {
          session_token: issued.sessionToken,
          otp: issued.notification.otp,
        });
        expect(verified.status).toBe(200);
        resetGrant = string(verified.data.reset_grant);
        ownRedisKeys.push(prefix + 'grant:' + digest(resetGrant));
      }
      const barrier = gate();
      if (operation === 'change') {
        const original = users.changePasswordIfCurrent.bind(users);
        jest.spyOn(users, 'changePasswordIfCurrent').mockImplementationOnce(async (...args) => {
          barrier.arrive();
          await barrier.wait;
          return original(...args);
        });
      } else {
        const original = users.resetPasswordIfEligible.bind(users);
        jest.spyOn(users, 'resetPasswordIfEligible').mockImplementationOnce(async (...args) => {
          barrier.arrive();
          await barrier.wait;
          return original(...args);
        });
      }
      const writing =
        operation === 'change'
          ? state.request(
              '/auths/change-password',
              { current_password: 'Password 123!', new_password: 'Changed123!' },
              { token: user.token },
            )
          : state.request('/auths/reset-password', {
              reset_grant: resetGrant,
              new_password: 'Changed123!',
            });
      try {
        await barrier.reached;
        expect((await status(admin, user, 'lock')).status).toBe(200);
      } finally {
        barrier.release();
      }
      expect((await writing).status).toBe(operation === 'change' ? 409 : 403);
      const after = await users.findCredentialsById(user.id);
      expect(after).toMatchObject({ status: 'inactive', password_hash: before.password_hash });
      expect(
        await state.db
          .collection('user_sessions')
          .countDocuments({ user_id: user.id, is_revoked: false }),
      ).toBe(0);
    },
  );

  it('suspends and restores platform state without changing Owner flags or preventing completion of old Orders', async () => {
    const admin = await state.fixture({ systemRole: 'admin' });
    const scenario = await state.scenario();
    const staff = await state.fixture();
    await state.staff(scenario.owner, scenario.restaurantId, staff);
    let order = record((await state.pos(scenario)).data.order);
    const path = '/admin/restaurants/' + scenario.restaurantId + '/status';
    const suspended = await state.request(
      path,
      { status: 'suspended', reason: 'Platform review' },
      { method: 'PATCH', token: admin.token },
    );
    expect(suspended.status).toBe(200);
    expect(suspended.data).toMatchObject({
      platform_status: 'suspended',
      accepts_orders: true,
      is_published: true,
      owner_id: scenario.owner.id.toHexString(),
    });
    expect(
      await state.db
        .collection('restaurants')
        .findOne({ _id: new Types.ObjectId(scenario.restaurantId) }),
    ).toMatchObject({
      platform_status_reason: 'Platform review',
      platform_status_changed_by_user_id: admin.id,
    });
    for (const result of [await state.pos(scenario, {}, staff), await state.qr(scenario)]) {
      expect(result.status).toBe(403);
      expect(result.body.details).toMatchObject({ reason: 'RESTAURANT_SUSPENDED' });
    }
    const orderPath = '/restaurants/' + scenario.restaurantId + '/orders/' + string(order.id);
    for (const result of [
      await state.request(
        orderPath + '/items',
        {
          expected_version: version(order),
          items: [{ menu_item_id: scenario.menuItem.id, quantity: 1 }],
        },
        { token: staff.token },
      ),
      await state.request(
        orderPath + '/items/' + string(orderItems(order)[0].id),
        { expected_version: version(order), quantity: 2 },
        { method: 'PATCH', token: staff.token },
      ),
    ]) {
      expect(result.status).toBe(403);
      expect(result.body.details).toMatchObject({ reason: 'RESTAURANT_SUSPENDED' });
    }
    order = await state.serve(scenario, order, staff);
    expect((await state.checkout(scenario, order, undefined, staff)).status).toBe(201);
    for (const [action, body] of [
      ['publish', { is_published: false }],
      ['online-orders', { accepts_orders: false }],
    ] as const)
      expect(
        (
          await state.request('/restaurants/' + scenario.restaurantId + '/' + action, body, {
            method: 'PATCH',
            token: scenario.owner.token,
          })
        ).status,
      ).toBe(200);
    const restored = await state.request(
      path,
      { status: 'active', reason: 'Review complete' },
      { method: 'PATCH', token: admin.token },
    );
    expect(restored.status).toBe(200);
    expect(restored.data).toMatchObject({
      platform_status: 'active',
      accepts_orders: false,
      is_published: false,
      owner_id: scenario.owner.id.toHexString(),
      deleted_at: null,
    });
  });

  it('rejects invalid filters, status bodies, query extras and forbidden field injection without writes', async () => {
    const admin = await state.fixture({ systemRole: 'admin' });
    const user = await state.fixture();
    const restaurant = await state.restaurant(user);
    const userPath = '/admin/users/' + user.id.toHexString() + '/status';
    const restaurantPath = '/admin/restaurants/' + string(restaurant.id) + '/status';
    for (const payload of [
      { action: 'inactive', reason: 'Bad action' },
      { action: 'lock', reason: '' },
      { action: 'lock', reason: null },
      { action: 'lock', reason: '😀'.repeat(501) },
      { action: 'lock', reason: 'Review', system_role: 'admin' },
    ])
      expect(
        (await state.request(userPath, payload, { method: 'PATCH', token: admin.token })).status,
      ).toBe(400);
    for (const payload of [
      { status: 'inactive', reason: 'Bad status' },
      { status: 'suspended', reason: ' ' },
      { status: 'suspended', reason: 'Review', accepts_orders: false },
      { status: 'active', reason: 'Review', owner_id: admin.id.toHexString() },
    ])
      expect(
        (await state.request(restaurantPath, payload, { method: 'PATCH', token: admin.token }))
          .status,
      ).toBe(400);
    for (const path of [
      '/admin/users?status=admin',
      '/admin/users?q=' + 'a'.repeat(101),
      '/admin/users?limit=101',
      '/admin/users?sort=secret',
      '/admin/restaurants?platform_status=inactive',
      '/admin/restaurants?owner_id=bad',
      '/admin/restaurants?q=' + 'a'.repeat(101),
    ])
      expect((await state.request(path, undefined, { token: admin.token })).status).toBe(400);
    expect(
      (
        await state.request(
          userPath + '?unknown=1',
          { action: 'lock', reason: 'Review' },
          { method: 'PATCH', token: admin.token },
        )
      ).status,
    ).toBe(400);
    expect(
      (
        await state.request(
          '/admin/users/' + new Types.ObjectId().toHexString() + '/status',
          { action: 'lock', reason: 'Review' },
          { method: 'PATCH', token: admin.token },
        )
      ).status,
    ).toBe(404);
    expect(
      (
        await state.request(
          '/admin/restaurants/not-an-id/status',
          { status: 'suspended', reason: 'Review' },
          { method: 'PATCH', token: admin.token },
        )
      ).status,
    ).toBe(400);
    expect((await state.app.get(UserRepository).findById(user.id))?.status).toBe('active');
    expect(
      (
        await state.db
          .collection('restaurants')
          .findOne({ _id: new Types.ObjectId(string(restaurant.id)) })
      )?.platform_status,
    ).toBe('active');
  });
});
