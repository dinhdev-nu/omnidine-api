import { randomUUID } from 'node:crypto';
import { Types } from 'mongoose';
import { RestaurantRepository } from 'src/modules/restaurants/persistence/restaurant.repository';
import { MembershipRepository } from 'src/modules/staff/persistence/membership.repository';
import { record, string } from '../../helpers/auth-test-app';
import { gate, tenantTestApp } from '../../helpers/tenant-test-app';
import type { TenantActor, TenantTestApp } from '../../helpers/tenant-test-app';

function version(membership: Record<string, unknown>): number {
  if (typeof membership.version !== 'number') throw new Error('Expected membership version.');
  return membership.version;
}

function rows(page: Record<string, unknown>): Record<string, unknown>[] {
  if (!Array.isArray(page.data)) throw new Error('Expected a page of records.');
  return page.data.map(record);
}

describe('Staff invitations, consent and tenant access through real HTTP and Mongo', () => {
  let state: TenantTestApp;
  beforeAll(async () => {
    state = await tenantTestApp();
  }, 30_000);
  beforeEach(async () => {
    await state.clearIpQuotas();
  });
  afterEach(() => jest.restoreAllMocks());
  afterAll(async () => {
    if (state) await state.close();
  });

  async function invite(owner: TenantActor, restaurantId: string, recipient: TenantActor) {
    return state.request(
      `/restaurants/${restaurantId}/staff`,
      { email: recipient.email },
      { token: owner.token },
    );
  }

  async function respond(
    recipient: TenantActor,
    membership: Record<string, unknown>,
    action: 'accept' | 'decline',
  ) {
    return state.request(
      `/users/me/invitations/${string(membership.id)}/respond`,
      {
        action,
        expected_version: version(membership),
      },
      { token: recipient.token },
    );
  }

  async function setStatus(
    owner: TenantActor,
    restaurantId: string,
    membership: Record<string, unknown>,
    status: 'active' | 'inactive',
  ) {
    return state.request(
      `/restaurants/${restaurantId}/staff/${string(membership.id)}/status`,
      {
        status,
        expected_version: version(membership),
      },
      { method: 'PATCH', token: owner.token },
    );
  }

  it('invites only a verified existing account, returns canonical consent data and never creates an account', async () => {
    const owner = await state.fixture({ fullName: 'Inviter Owner' });
    const recipient = await state.fixture({ fullName: 'Invited User' });
    const pending = await state.fixture({ status: 'pending' });
    const locked = await state.fixture({ status: 'inactive' });
    const restaurant = await state.restaurant(owner);
    const restaurantId = string(restaurant.id);
    const invited = await state.request(
      `/restaurants/${restaurantId}/staff`,
      { email: ` ${recipient.email.toUpperCase()} ` },
      { token: owner.token },
    );
    expect(invited.status).toBe(201);
    expect(invited.data).toMatchObject({
      restaurant_id: restaurantId,
      user_id: recipient.id.toHexString(),
      user: {
        id: recipient.id.toHexString(),
        email: recipient.email,
        full_name: recipient.fullName,
      },
      status: 'pending',
      version: 0,
      accepted_at: null,
      responded_at: null,
      status_changed_by_user_id: owner.id.toHexString(),
    });
    expect(Object.keys(record(invited.data.user)).sort()).toEqual(['email', 'full_name', 'id']);
    const staff = await state.request(`/restaurants/${restaurantId}/staff`, undefined, {
      token: owner.token,
    });
    expect(staff.status).toBe(200);
    expect(rows(staff.data)).toEqual([invited.data]);
    const inbox = await state.request('/users/me/invitations', undefined, {
      token: recipient.token,
    });
    expect(inbox.status).toBe(200);
    expect(rows(inbox.data)).toEqual([
      {
        membership: invited.data,
        restaurant: { id: restaurantId, name: restaurant.name, slug: restaurant.slug },
        inviter: { id: owner.id.toHexString(), email: owner.email, full_name: owner.fullName },
      },
    ]);
    expect(
      (
        await state.request(`/tenant-test/${restaurantId}/access`, undefined, {
          token: recipient.token,
        })
      ).status,
    ).toBe(404);
    expect(
      rows(
        (await state.request('/users/me/restaurants', undefined, { token: recipient.token })).data,
      ),
    ).toEqual([]);
    const unknown = `not-registered-${randomUUID()}@omnidine.test`;
    const unavailable: unknown[] = [];
    try {
      for (const email of [pending.email, locked.email, unknown]) {
        const result = await state.request(
          `/restaurants/${restaurantId}/staff`,
          { email },
          { token: owner.token },
        );
        expect(result.status).toBe(400);
        expect(result.body.details).toEqual({ reason: 'INVITEE_NOT_READY' });
        expect(JSON.stringify(result.body)).not.toContain(email);
        unavailable.push(result.body.message);
      }
      expect(new Set(unavailable).size).toBe(1);
      expect(await state.db.collection('users').countDocuments({ email: unknown })).toBe(0);
    } finally {
      await state.db.collection('users').deleteMany({ email: unknown });
    }
    expect((await invite(owner, restaurantId, owner)).status).toBe(400);
    expect(
      await state.db
        .collection('staff')
        .countDocuments({ restaurant_id: new Types.ObjectId(restaurantId) }),
    ).toBe(1);
  });

  it('returns duplicate pending invitations without writes and serializes concurrent invites using the unique pair index', async () => {
    const owner = await state.fixture();
    const recipient = await state.fixture();
    const restaurantId = string((await state.restaurant(owner)).id);
    const repository = state.app.get(MembershipRepository);
    const original = repository.findByRestaurantAndUser.bind(repository);
    const barrier = gate();
    let readers = 0;
    jest.spyOn(repository, 'findByRestaurantAndUser').mockImplementation(async (...args) => {
      const current = await original(...args);
      if (args[0].toHexString() === restaurantId && current === null && readers < 2) {
        if (++readers === 2) barrier.arrive();
        await barrier.wait;
      }
      return current;
    });
    const first = invite(owner, restaurantId, recipient);
    const second = invite(owner, restaurantId, recipient);
    try {
      await barrier.reached;
    } finally {
      barrier.release();
    }
    const results = await Promise.all([first, second]);
    expect(results.map((result) => result.status).sort()).toEqual([200, 201]);
    expect(results[0].data).toEqual(results[1].data);
    const before = results[0].data;
    const repeated = await invite(owner, restaurantId, recipient);
    expect(repeated.status).toBe(200);
    expect(repeated.data).toEqual(before);
    expect(
      await state.db
        .collection('staff')
        .countDocuments({ restaurant_id: new Types.ObjectId(restaurantId), user_id: recipient.id }),
    ).toBe(1);
    const indexes = await state.db.collection('staff').indexes();
    expect(
      indexes.some(
        (index) => index.unique && index.key.restaurant_id === 1 && index.key.user_id === 1,
      ),
    ).toBe(true);
  }, 20_000);

  it('limits consent to the recipient, rejects stale/double acceptance and makes accepted Staff access distinct from Owner access', async () => {
    const owner = await state.fixture();
    const recipient = await state.fixture();
    const outsider = await state.fixture();
    const restaurantId = string((await state.restaurant(owner)).id);
    const pending = (await invite(owner, restaurantId, recipient)).data;
    expect((await respond(outsider, pending, 'accept')).status).toBe(404);
    const accepted = await respond(recipient, pending, 'accept');
    expect(accepted.status).toBe(200);
    expect(accepted.data).toMatchObject({
      status: 'active',
      version: version(pending) + 1,
      status_changed_by_user_id: recipient.id.toHexString(),
    });
    expect(accepted.data.accepted_at).toEqual(expect.any(String));
    expect(accepted.data.responded_at).toBe(accepted.data.accepted_at);
    expect((await respond(recipient, pending, 'accept')).status).toBe(409);
    expect((await respond(recipient, accepted.data, 'accept')).status).toBe(409);
    const access = await state.request(`/tenant-test/${restaurantId}/access`, undefined, {
      token: recipient.token,
    });
    expect(access.status).toBe(200);
    expect(access.data).toEqual({
      userId: recipient.id.toHexString(),
      restaurantId,
      role: 'staff',
      membershipId: pending.id,
    });
    expect(
      rows(
        (await state.request('/users/me/restaurants', undefined, { token: recipient.token })).data,
      ),
    ).toMatchObject([{ role: 'staff', membership_id: pending.id }]);
    for (const path of [`/restaurants/${restaurantId}`, `/restaurants/${restaurantId}/staff`]) {
      const rejected = await state.request(path, undefined, { token: recipient.token });
      expect(rejected.status).toBe(403);
      expect(rejected.body.errorCode).toBe('AUTH_002');
    }
    await state.db
      .collection('users')
      .updateOne({ _id: recipient.id }, { $set: { system_role: 'admin' } });
    expect(
      (
        await state.request(`/restaurants/${restaurantId}/staff`, undefined, {
          token: recipient.token,
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await state.request(`/tenant-test/${restaurantId}/access`, undefined, {
          token: recipient.token,
        })
      ).data.role,
    ).toBe('staff');
    expect((await invite(owner, restaurantId, recipient)).status).toBe(409);
    expect(
      (
        await state.request(`/restaurants/${restaurantId}/staff/${string(pending.id)}`, undefined, {
          token: owner.token,
        })
      ).data,
    ).toEqual(accepted.data);
  });

  it.each(['decline', 'withdraw'] as const)(
    'requires a fresh invitation revision after %s and never reactivates an unaccepted membership',
    async (action) => {
      const owner = await state.fixture();
      const recipient = await state.fixture();
      const restaurantId = string((await state.restaurant(owner)).id);
      const pending = (await invite(owner, restaurantId, recipient)).data;
      const ended =
        action === 'decline'
          ? await respond(recipient, pending, 'decline')
          : await setStatus(owner, restaurantId, pending, 'inactive');
      expect(ended.status).toBe(200);
      expect(ended.data).toMatchObject({
        status: action === 'decline' ? 'declined' : 'inactive',
        accepted_at: null,
        version: version(pending) + 1,
      });
      expect((await setStatus(owner, restaurantId, ended.data, 'active')).status).toBe(409);
      expect(
        (
          await state.request(`/tenant-test/${restaurantId}/access`, undefined, {
            token: recipient.token,
          })
        ).status,
      ).toBe(404);
      const reinvited = await invite(owner, restaurantId, recipient);
      expect(reinvited.status).toBe(201);
      expect(reinvited.data).toMatchObject({
        id: pending.id,
        status: 'pending',
        accepted_at: null,
        responded_at: null,
        version: version(ended.data) + 1,
      });
      expect((await respond(recipient, pending, 'accept')).status).toBe(409);
      const accepted = await respond(recipient, reinvited.data, 'accept');
      expect(accepted.status).toBe(200);
      expect(accepted.data.status).toBe('active');
      expect(
        await state.db.collection('staff').countDocuments({
          restaurant_id: new Types.ObjectId(restaurantId),
          user_id: recipient.id,
        }),
      ).toBe(1);
    },
  );

  it('keeps accepted evidence through deactivate/reactivate, rejects stale writes and makes valid status no-ops write nothing', async () => {
    const owner = await state.fixture();
    const recipient = await state.fixture();
    const restaurantId = string((await state.restaurant(owner)).id);
    const accepted = (
      await respond(recipient, (await invite(owner, restaurantId, recipient)).data, 'accept')
    ).data;
    const unchanged = await setStatus(owner, restaurantId, accepted, 'active');
    expect(unchanged.status).toBe(200);
    expect(unchanged.data).toEqual(accepted);
    const inactive = await setStatus(owner, restaurantId, accepted, 'inactive');
    expect(inactive.status).toBe(200);
    expect(inactive.data).toMatchObject({
      status: 'inactive',
      version: version(accepted) + 1,
      accepted_at: accepted.accepted_at,
      responded_at: accepted.responded_at,
      status_changed_by_user_id: owner.id.toHexString(),
    });
    expect(
      (
        await state.request(`/tenant-test/${restaurantId}/access`, undefined, {
          token: recipient.token,
        })
      ).status,
    ).toBe(404);
    expect(
      rows(
        (await state.request('/users/me/restaurants', undefined, { token: recipient.token })).data,
      ),
    ).toEqual([]);
    expect((await setStatus(owner, restaurantId, accepted, 'active')).status).toBe(409);
    expect((await invite(owner, restaurantId, recipient)).status).toBe(409);
    expect((await setStatus(owner, restaurantId, inactive.data, 'inactive')).data).toEqual(
      inactive.data,
    );
    const active = await setStatus(owner, restaurantId, inactive.data, 'active');
    expect(active.status).toBe(200);
    expect(active.data).toMatchObject({
      id: accepted.id,
      restaurant_id: restaurantId,
      user_id: recipient.id.toHexString(),
      status: 'active',
      version: version(inactive.data) + 1,
      accepted_at: accepted.accepted_at,
    });
    expect(
      (
        await state.request(`/tenant-test/${restaurantId}/access`, undefined, {
          token: recipient.token,
        })
      ).status,
    ).toBe(200);
  });

  it('allows only one writer when withdraw and accept read the same invitation revision', async () => {
    const owner = await state.fixture();
    const recipient = await state.fixture();
    const restaurantId = string((await state.restaurant(owner)).id);
    const pending = (await invite(owner, restaurantId, recipient)).data;
    const id = string(pending.id);
    const repository = state.app.get(MembershipRepository);
    const originalFind = repository.findById.bind(repository);
    const originalScopedFind = repository.findByIdInRestaurant.bind(repository);
    const barrier = gate();
    let readers = 0;
    const pause = async (): Promise<void> => {
      if (++readers <= 2) {
        if (readers === 2) barrier.arrive();
        await barrier.wait;
      }
    };
    jest.spyOn(repository, 'findById').mockImplementation(async (...args) => {
      const current = await originalFind(...args);
      if (current?._id.toHexString() === id) await pause();
      return current;
    });
    jest.spyOn(repository, 'findByIdInRestaurant').mockImplementation(async (...args) => {
      const current = await originalScopedFind(...args);
      if (current?._id.toHexString() === id) await pause();
      return current;
    });
    const accepting = respond(recipient, pending, 'accept');
    const withdrawing = setStatus(owner, restaurantId, pending, 'inactive');
    try {
      await barrier.reached;
    } finally {
      barrier.release();
    }
    const results = await Promise.all([accepting, withdrawing]);
    expect(results.map((result) => result.status).sort()).toEqual([200, 409]);
    const current = await state.db.collection('staff').findOne({ _id: new Types.ObjectId(id) });
    expect(current?.__v).toBe(version(pending) + 1);
    if (current?.status === 'active') {
      expect(current.accepted_at).toBeInstanceOf(Date);
      expect(current.status_changed_by_user_id).toEqual(recipient.id);
    } else {
      expect(current).toMatchObject({ status: 'inactive', accepted_at: null });
      expect(current?.status_changed_by_user_id).toEqual(owner.id);
    }
  }, 20_000);

  it('resolves current User display data without changing membership revision and rejects old metadata/relink APIs', async () => {
    const owner = await state.fixture();
    const recipient = await state.fixture();
    const restaurantId = string((await state.restaurant(owner)).id);
    const otherRestaurantId = string((await state.restaurant(owner)).id);
    const membership = (await invite(owner, restaurantId, recipient)).data;
    const changed = await state.request(
      '/users/me',
      { full_name: 'New Self Name' },
      { method: 'PATCH', token: recipient.token },
    );
    expect(changed.status).toBe(200);
    const detailPath = `/restaurants/${restaurantId}/staff/${string(membership.id)}`;
    const detail = await state.request(detailPath, undefined, { token: owner.token });
    expect(detail.status).toBe(200);
    expect(record(detail.data.user).full_name).toBe('New Self Name');
    expect(detail.data.version).toBe(membership.version);
    expect(detail.data.updated_at).toBe(membership.updated_at);
    expect(
      (
        await state.request(
          `/restaurants/${otherRestaurantId}/staff/${string(membership.id)}`,
          undefined,
          { token: owner.token },
        )
      ).status,
    ).toBe(404);
    for (const method of ['PATCH', 'DELETE'])
      expect(
        (
          await state.request(
            detailPath,
            { full_name: 'Owner Override' },
            { method, token: owner.token },
          )
        ).status,
      ).toBe(404);
    for (const input of [
      { full_name: 'Alias' },
      { user_id: owner.id.toHexString() },
      { restaurant_id: otherRestaurantId },
      { permissions: { manage_menu: true } },
    ])
      expect(
        (
          await state.request(
            `${detailPath}/status`,
            { status: 'inactive', expected_version: version(membership), ...input },
            { method: 'PATCH', token: owner.token },
          )
        ).status,
      ).toBe(400);
    expect(
      (
        await state.request(`/restaurants/${restaurantId}/staff?unknown=1`, undefined, {
          token: owner.token,
        })
      ).status,
    ).toBe(400);
    expect(
      (await state.request('/users/me/invitations?limit=0', undefined, { token: recipient.token }))
        .status,
    ).toBe(400);
    expect(
      (
        await state.request('/users/me/invitations?unknown=1', undefined, {
          token: recipient.token,
        })
      ).status,
    ).toBe(400);
    const unchanged = await state.request(detailPath, undefined, { token: owner.token });
    expect(unchanged.data).toEqual(detail.data);
    const raw = await state.db
      .collection('staff')
      .findOne({ _id: new Types.ObjectId(string(membership.id)) });
    expect(raw).not.toHaveProperty('full_name');
    expect(raw).not.toHaveProperty('permissions');
  });

  it('keeps suspended membership access but blocks invite/accept/reactivate after archive and hides archived Staff scope', async () => {
    const owner = await state.fixture();
    const activeRecipient = await state.fixture();
    const pendingRecipient = await state.fixture();
    const restaurantId = string((await state.restaurant(owner)).id);
    const active = (
      await respond(
        activeRecipient,
        (await invite(owner, restaurantId, activeRecipient)).data,
        'accept',
      )
    ).data;
    const pending = (await invite(owner, restaurantId, pendingRecipient)).data;
    await state.db
      .collection('restaurants')
      .updateOne(
        { _id: new Types.ObjectId(restaurantId) },
        { $set: { platform_status: 'suspended' } },
      );
    expect(
      (
        await state.request(`/tenant-test/${restaurantId}/access`, undefined, {
          token: activeRecipient.token,
        })
      ).status,
    ).toBe(200);
    expect(
      rows(
        (await state.request('/users/me/restaurants', undefined, { token: activeRecipient.token }))
          .data,
      ),
    ).toMatchObject([{ role: 'staff', restaurant: { platform_status: 'suspended' } }]);
    const inactive = await setStatus(owner, restaurantId, active, 'inactive');
    expect(inactive.status).toBe(200);
    expect(
      (
        await state.request(`/restaurants/${restaurantId}`, undefined, {
          method: 'DELETE',
          token: owner.token,
        })
      ).status,
    ).toBe(200);
    expect((await invite(owner, restaurantId, pendingRecipient)).status).toBe(409);
    expect((await respond(pendingRecipient, pending, 'accept')).status).toBe(409);
    expect((await setStatus(owner, restaurantId, inactive.data, 'active')).status).toBe(409);
    expect(
      (
        await state.request(`/tenant-test/${restaurantId}/access`, undefined, {
          token: activeRecipient.token,
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await state.request(`/tenant-test/${restaurantId}/access`, undefined, {
          token: owner.token,
        })
      ).status,
    ).toBe(403);
    expect(
      rows(
        (await state.request('/users/me/restaurants', undefined, { token: activeRecipient.token }))
          .data,
      ),
    ).toEqual([]);
    expect(
      (await state.request(`/restaurants/${restaurantId}`, undefined, { token: owner.token }))
        .status,
    ).toBe(200);
    const declined = await respond(pendingRecipient, pending, 'decline');
    expect(declined.status).toBe(200);
    expect(declined.data.status).toBe('declined');
  });

  it('rejects acceptance paused on an old snapshot when archive wins the shared Restaurant revision', async () => {
    const owner = await state.fixture();
    const recipient = await state.fixture();
    const restaurantId = string((await state.restaurant(owner)).id);
    const pending = (await invite(owner, restaurantId, recipient)).data;
    const repository = state.app.get(RestaurantRepository);
    const original = repository.touchActive.bind(repository);
    const barrier = gate();
    let paused = false;
    jest.spyOn(repository, 'touchActive').mockImplementation(async (...args) => {
      if (args[0].toHexString() === restaurantId && !paused) {
        paused = true;
        barrier.arrive();
        await barrier.wait;
      }
      return original(...args);
    });
    const accepting = respond(recipient, pending, 'accept');
    try {
      await barrier.reached;
      expect(
        (
          await state.request(`/restaurants/${restaurantId}`, undefined, {
            method: 'DELETE',
            token: owner.token,
          })
        ).status,
      ).toBe(200);
    } finally {
      barrier.release();
    }
    expect((await accepting).status).toBe(409);
    expect(
      await state.db.collection('staff').findOne({ _id: new Types.ObjectId(string(pending.id)) }),
    ).toMatchObject({ status: 'pending', accepted_at: null, __v: version(pending) });
    expect(
      (
        await state.request(`/tenant-test/${restaurantId}/access`, undefined, {
          token: recipient.token,
        })
      ).status,
    ).toBe(404);
  }, 20_000);
});
