import { randomUUID } from 'node:crypto';
import { Types } from 'mongoose';
import { AppConfigService } from 'src/config/config.service';
import { MongoTransactionService } from 'src/infrastructure/mongo/mongo-transaction.service';
import { RestaurantRepository } from 'src/modules/restaurants/persistence/restaurant.repository';
import { record, string } from '../../helpers/auth-test-app';
import { gate, tenantTestApp } from '../../helpers/tenant-test-app';
import type { TenantTestApp } from '../../helpers/tenant-test-app';

function rows(page: Record<string, unknown>): Record<string, unknown>[] {
  if (!Array.isArray(page.data)) throw new Error('Expected a page of records.');
  return page.data.map(record);
}

describe('Restaurants and workspace through real HTTP and Mongo', () => {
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

  it('isolates real mutation quotas by authenticated actor and tenant without charging reads', async () => {
    const owner = await state.fixture();
    const staff = await state.fixture();
    const first = await state.restaurant(owner);
    const second = await state.restaurant(owner);
    const now = new Date();
    await state.db.collection('staff').insertOne({
      restaurant_id: new Types.ObjectId(string(first.id)),
      user_id: staff.id,
      status: 'active',
      invited_at: now,
      accepted_at: now,
      responded_at: now,
      status_changed_by_user_id: staff.id,
      __v: 1,
      created_at: now,
      updated_at: now,
    });
    const quota = state.app.get(AppConfigService).throttler;
    const previousLimit = quota.private_mutation_limit;
    quota.private_mutation_limit = 1;
    try {
      const path = `/tenant-test/${string(first.id)}/mutation`;
      expect((await state.request(path, {}, { token: owner.token })).status).toBe(200);
      const blocked = await state.request(path, {}, { token: owner.token });
      expect(blocked.status).toBe(429);
      expect(blocked.body.errorCode).toBe('RATELIMIT_001');
      expect(Number(blocked.retryAfter)).toBeGreaterThan(0);
      expect((await state.request(path, {}, { token: staff.token })).status).toBe(200);
      expect(
        (
          await state.request(
            `/tenant-test/${string(second.id)}/mutation`,
            {},
            { token: owner.token },
          )
        ).status,
      ).toBe(200);
      expect(
        (
          await state.request(`/tenant-test/${string(first.id)}/access`, undefined, {
            token: owner.token,
          })
        ).status,
      ).toBe(200);
    } finally {
      quota.private_mutation_limit = previousLimit;
    }
  });

  it('creates multiple owned restaurants with server defaults and excludes forbidden ownership/settings', async () => {
    const owner = await state.fixture();
    const first = await state.restaurant(owner);
    const second = await state.restaurant(owner);
    expect(first).toMatchObject({
      owner_id: owner.id.toHexString(),
      phone: null,
      logo_url: null,
      operating_hours: null,
      is_published: false,
      accepts_orders: false,
      platform_status: 'active',
      currency: 'VND',
      timezone: 'Asia/Ho_Chi_Minh',
      tax_rate: 0,
      service_charge_rate: 0,
      deleted_at: null,
    });
    const persisted = await state.db
      .collection('restaurants')
      .findOne({ _id: new Types.ObjectId(string(first.id)) });
    expect(persisted).not.toHaveProperty('currency');
    expect(persisted).not.toHaveProperty('timezone');
    expect(first).not.toHaveProperty('logo_public_id');
    const listed = await state.request('/restaurants', undefined, { token: owner.token });
    expect(listed.status).toBe(200);
    expect(
      rows(listed.data)
        .map((restaurant) => restaurant.id)
        .sort(),
    ).toEqual([first.id, second.id].sort());
    for (const fields of [
      { owner_id: new Types.ObjectId().toHexString() },
      { system_role: 'admin' },
      { currency: 'USD' },
      { timezone: 'UTC' },
      { platform_status: 'active' },
      { is_published: true },
      { accepts_orders: true },
    ]) {
      const rejected = await state.request(
        '/restaurants',
        {
          name: 'Injected',
          slug: `invalid-${randomUUID()}`,
          address: 'Address',
          city: 'City',
          ...fields,
        },
        { token: owner.token },
      );
      expect(rejected.status).toBe(400);
    }
    expect(await state.db.collection('restaurants').countDocuments({ owner_id: owner.id })).toBe(2);
  });

  it('enforces the real global slug index across concurrent creators and validates query input', async () => {
    const first = await state.fixture();
    const second = await state.fixture();
    const slug = `unique-${randomUUID()}`;
    const payload = { name: 'Unique', slug, address: 'Address', city: 'City' };
    const results = await Promise.all([
      state.request('/restaurants', payload, { token: first.token }),
      state.request('/restaurants', payload, { token: second.token }),
    ]);
    expect(results.map((result) => result.status).sort()).toEqual([201, 409]);
    expect(await state.db.collection('restaurants').countDocuments({ slug })).toBe(1);
    expect(
      (await state.request('/restaurants/check-slug', { slug }, { token: first.token })).data,
    ).toEqual({ slug, available: false });
    for (const path of [
      '/restaurants?unexpected=1',
      '/restaurants?page=0',
      '/restaurants?limit=101',
      '/restaurants?archived=invalid',
      '/users/me/restaurants?unexpected=1',
    ])
      expect((await state.request(path, undefined, { token: first.token })).status).toBe(400);
    expect(
      (await state.request('/restaurants/not-an-object-id', undefined, { token: first.token }))
        .status,
    ).toBe(400);
  });

  it('hides foreign tenant resources and grants no tenant bypass to an unrelated Admin', async () => {
    const owner = await state.fixture();
    const foreignOwner = await state.fixture();
    const admin = await state.fixture({ systemRole: 'admin' });
    const restaurant = await state.restaurant(owner);
    const path = `/restaurants/${string(restaurant.id)}`;
    const operations = [
      { path, method: 'GET' },
      { path, method: 'PATCH', body: { name: 'Unauthorized' } },
      { path, method: 'DELETE' },
      { path: `${path}/publish`, method: 'PATCH', body: { is_published: false } },
      { path: `${path}/online-orders`, method: 'PATCH', body: { accepts_orders: false } },
    ];
    for (const actor of [foreignOwner, admin]) {
      for (const operation of operations) {
        const response = await state.request(operation.path, operation.body, {
          method: operation.method,
          token: actor.token,
        });
        expect(response.status).toBe(404);
        expect(response.body.errorCode).toBe('RESOURCE_001');
      }
      expect(
        rows((await state.request('/restaurants', undefined, { token: actor.token })).data),
      ).toEqual([]);
    }
    expect((await state.request(path, undefined, { token: owner.token })).data).toEqual(restaurant);
  });

  it('validates the entire profile patch atomically and preserves null, omitted fields and existing Order snapshots', async () => {
    const owner = await state.fixture();
    const restaurant = await state.restaurant(owner);
    const id = string(restaurant.id);
    const path = `/restaurants/${id}`;
    const orderId = await state.openOrder(id, owner.id);
    const updated = await state.request(
      path,
      {
        name: 'Updated',
        phone: 'Contact',
        tax_rate: 0.123456,
        service_charge_rate: 0.1,
        operating_hours: [
          { day: 1, is_closed: false, open_time: '09:00', close_time: '17:00' },
          { day: 2, is_closed: true },
        ],
      },
      { method: 'PATCH', token: owner.token },
    );
    expect(updated.status).toBe(200);
    expect(updated.data).toMatchObject({ name: 'Updated', phone: 'Contact', tax_rate: 0.123456 });
    const oldOrder = await state.db.collection('orders').findOne({ _id: orderId });
    expect(oldOrder).toMatchObject({ tax_rate: 0, service_charge_rate: 0, total_amount: 10_000 });
    const forbidden = [
      {},
      { owner_id: owner.id.toHexString() },
      { slug: 'changed-slug' },
      { platform_status: 'suspended' },
      { currency: 'VND' },
      { timezone: 'Asia/Ho_Chi_Minh' },
      { is_published: true },
      { accepts_orders: true },
      { tax_rate: -0.1 },
      { service_charge_rate: 1.01 },
      { tax_rate: 0.1234567 },
      { operating_hours: [{ day: 1, is_closed: false }] },
      { operating_hours: [{ day: 1, is_closed: false, open_time: '17:00', close_time: '09:00' }] },
      {
        operating_hours: [
          { day: 1, is_closed: true },
          { day: 1, is_closed: true },
        ],
      },
      { operating_hours: [{ day: 7, is_closed: true }] },
    ];
    for (const fields of forbidden) {
      const body = Object.keys(fields).length ? { name: 'Must not persist', ...fields } : {};
      expect(
        (await state.request(path, body, { method: 'PATCH', token: owner.token })).status,
      ).toBe(400);
      expect((await state.request(path, undefined, { token: owner.token })).data).toEqual(
        updated.data,
      );
    }
    const omitted = await state.request(
      path,
      { city: 'New City' },
      { method: 'PATCH', token: owner.token },
    );
    expect(omitted.data.phone).toBe('Contact');
    const cleared = await state.request(
      path,
      { phone: null, description: null, operating_hours: null },
      { method: 'PATCH', token: owner.token },
    );
    expect(cleared.status).toBe(200);
    expect(cleared.data).toMatchObject({ phone: null, description: null, operating_hours: null });
    const unicode = await state.request(
      path,
      { name: '😀'.repeat(150) },
      { method: 'PATCH', token: owner.token },
    );
    expect(unicode.status).toBe(200);
    expect(unicode.data.name).toBe('😀'.repeat(150));
    expect(
      (
        await state.request(
          path,
          { name: '😀'.repeat(151), city: 'Must not persist' },
          { method: 'PATCH', token: owner.token },
        )
      ).status,
    ).toBe(400);
    expect((await state.request(path, undefined, { token: owner.token })).data).toEqual(
      unicode.data,
    );
  });

  it('keeps publication and receiving independent and validates real saleable catalog without requiring tables or open hours', async () => {
    const owner = await state.fixture();
    const restaurant = await state.restaurant(owner);
    const id = string(restaurant.id);
    const path = `/restaurants/${id}`;
    for (const [suffix, body] of [
      ['publish', { is_published: true }],
      ['online-orders', { accepts_orders: true }],
    ] as const)
      expect(
        (await state.request(`${path}/${suffix}`, body, { method: 'PATCH', token: owner.token }))
          .status,
      ).toBe(409);
    const catalog = await state.saleableCatalog(id);
    await state.request(
      path,
      { operating_hours: [{ day: 1, is_closed: true }] },
      { method: 'PATCH', token: owner.token },
    );
    const receiving = await state.request(
      `${path}/online-orders`,
      { accepts_orders: true },
      { method: 'PATCH', token: owner.token },
    );
    expect(receiving.status).toBe(200);
    expect(receiving.data).toMatchObject({ accepts_orders: true, is_published: false });
    expect(
      await state.db.collection('tables').countDocuments({ restaurant_id: new Types.ObjectId(id) }),
    ).toBe(0);
    const published = await state.request(
      `${path}/publish`,
      { is_published: true },
      { method: 'PATCH', token: owner.token },
    );
    expect(published.status).toBe(200);
    expect(published.data).toMatchObject({ accepts_orders: true, is_published: true });
    const closed = await state.request(
      `${path}/online-orders`,
      { accepts_orders: false },
      { method: 'PATCH', token: owner.token },
    );
    expect(closed.data).toMatchObject({ accepts_orders: false, is_published: true });
    await state.db
      .collection('menu_items')
      .updateOne({ _id: catalog.itemId }, { $set: { is_available: false } });
    expect((await state.request(path, undefined, { token: owner.token })).data).toMatchObject({
      is_published: true,
      accepts_orders: false,
    });
    expect(
      (
        await state.request(
          `${path}/online-orders`,
          { accepts_orders: true },
          { method: 'PATCH', token: owner.token },
        )
      ).status,
    ).toBe(409);
    expect(
      (
        await state.request(
          `${path}/publish`,
          { is_published: false },
          { method: 'PATCH', token: owner.token },
        )
      ).status,
    ).toBe(200);
    expect(
      (
        await state.request(
          `${path}/online-orders`,
          { accepts_orders: false },
          { method: 'PATCH', token: owner.token },
        )
      ).status,
    ).toBe(200);
  });

  it('paginates and deduplicates ownership plus accepted membership, keeps suspended workspaces and filters archived history', async () => {
    const actor = await state.fixture();
    const other = await state.fixture();
    const owned = [await state.restaurant(actor), await state.restaurant(actor)];
    const foreign: Record<string, unknown>[] = [];
    for (let index = 0; index < 5; index++) foreign.push(await state.restaurant(other));
    const archivedOwn = await state.restaurant(actor);
    const now = new Date();
    const memberships = [
      { restaurant: owned[0], status: 'active', accepted_at: now },
      { restaurant: foreign[0], status: 'active', accepted_at: now },
      { restaurant: foreign[1], status: 'pending', accepted_at: null },
      { restaurant: foreign[2], status: 'inactive', accepted_at: now },
      { restaurant: foreign[3], status: 'declined', accepted_at: null },
      { restaurant: foreign[4], status: 'active', accepted_at: now },
    ];
    await state.db.collection('staff').insertMany(
      memberships.map((membership) => ({
        restaurant_id: new Types.ObjectId(string(membership.restaurant.id)),
        user_id: actor.id,
        status: membership.status,
        invited_at: now,
        accepted_at: membership.accepted_at,
        responded_at: membership.status === 'pending' ? null : now,
        status_changed_by_user_id: other.id,
        created_at: now,
        updated_at: now,
        __v: 0,
      })),
    );
    await state.db
      .collection('restaurants')
      .updateOne(
        { _id: new Types.ObjectId(string(foreign[0].id)) },
        { $set: { platform_status: 'suspended' } },
      );
    for (const [owner, restaurant] of [
      [actor, archivedOwn],
      [other, foreign[4]],
    ] as const)
      expect(
        (
          await state.request(`/restaurants/${string(restaurant.id)}`, undefined, {
            method: 'DELETE',
            token: owner.token,
          })
        ).status,
      ).toBe(200);
    const allIds = [...owned, ...foreign, archivedOwn].map(
      (restaurant) => new Types.ObjectId(string(restaurant.id)),
    );
    await state.db
      .collection('restaurants')
      .updateMany({ _id: { $in: allIds } }, { $set: { created_at: now } });
    const first = await state.request('/users/me/restaurants?limit=2', undefined, {
      token: actor.token,
    });
    const second = await state.request('/users/me/restaurants?page=2&limit=2', undefined, {
      token: actor.token,
    });
    expect(first.status).toBe(200);
    expect(first.data.pagination).toEqual({ page: 1, limit: 2, total: 3, total_pages: 2 });
    const workspaces = [...rows(first.data), ...rows(second.data)];
    const expected = [...owned, foreign[0]]
      .map((restaurant) => string(restaurant.id))
      .sort()
      .reverse();
    expect(workspaces.map((workspace) => record(workspace.restaurant).id)).toEqual(expected);
    const ownerWorkspace = workspaces.find(
      (workspace) => record(workspace.restaurant).id === owned[0].id,
    );
    expect(ownerWorkspace).toMatchObject({ role: 'owner', membership_id: null });
    expect(
      workspaces.find((workspace) => record(workspace.restaurant).id === foreign[0].id),
    ).toMatchObject({ role: 'staff', restaurant: { platform_status: 'suspended' } });
    const history = await state.request('/restaurants?archived=only', undefined, {
      token: actor.token,
    });
    expect(rows(history.data).map((restaurant) => restaurant.id)).toEqual([archivedOwn.id]);
    expect(
      (
        await state.request(`/restaurants/${string(archivedOwn.id)}`, undefined, {
          token: actor.token,
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await state.request(`/tenant-test/${string(foreign[4].id)}/access`, undefined, {
          token: actor.token,
        })
      ).status,
    ).toBe(404);
  });

  it('rejects archive with an open Order, then preserves history and the unique slug after a valid archive', async () => {
    const owner = await state.fixture();
    const restaurant = await state.restaurant(owner);
    const id = string(restaurant.id);
    await state.saleableCatalog(id);
    await state.request(
      `/restaurants/${id}/publish`,
      { is_published: true },
      { method: 'PATCH', token: owner.token },
    );
    await state.request(
      `/restaurants/${id}/online-orders`,
      { accepts_orders: true },
      { method: 'PATCH', token: owner.token },
    );
    const orderId = await state.openOrder(id, owner.id);
    const blocked = await state.request(`/restaurants/${id}`, undefined, {
      method: 'DELETE',
      token: owner.token,
    });
    expect(blocked.status).toBe(409);
    expect(
      (await state.request(`/restaurants/${id}`, undefined, { token: owner.token })).data,
    ).toMatchObject({ deleted_at: null, is_published: true, accepts_orders: true });
    await state.db.collection('orders').updateOne(
      { _id: orderId },
      {
        $set: {
          status: 'cancelled',
          cancelled_at: new Date(),
          cancelled_by_user_id: owner.id,
          cancel_reason: 'Cancelled fixture',
        },
      },
    );
    const archived = await state.request(`/restaurants/${id}`, undefined, {
      method: 'DELETE',
      token: owner.token,
    });
    expect(archived.status).toBe(200);
    expect(archived.data).toMatchObject({ is_published: false, accepts_orders: false });
    expect(archived.data.deleted_at).toEqual(expect.any(String));
    expect(await state.db.collection('orders').countDocuments({ _id: orderId })).toBe(1);
    expect(
      (await state.request(`/restaurants/${id}`, undefined, { token: owner.token })).status,
    ).toBe(200);
    expect(
      (
        await state.request(
          '/restaurants/check-slug',
          { slug: restaurant.slug },
          { token: owner.token },
        )
      ).data.available,
    ).toBe(false);
    expect(
      (
        await state.request(
          '/restaurants',
          { name: 'Reuse', address: 'Address', city: 'City', slug: restaurant.slug },
          { token: owner.token },
        )
      ).status,
    ).toBe(409);
    for (const body of [{ name: 'After archive' }, { accepts_orders: true }]) {
      const suffix = 'accepts_orders' in body ? '/online-orders' : '';
      const rejected = await state.request(`/restaurants/${id}${suffix}`, body, {
        method: 'PATCH',
        token: owner.token,
      });
      expect(rejected.status).toBe(409);
      expect(rejected.body.details).toEqual({ reason: 'RESTAURANT_ARCHIVED' });
    }
  });

  it('retries archive against the shared Restaurant revision when an Order creation commits first', async () => {
    const owner = await state.fixture();
    const restaurant = await state.restaurant(owner);
    const id = new Types.ObjectId(string(restaurant.id));
    await state.saleableCatalog(id.toHexString());
    expect(
      (
        await state.request(
          `/restaurants/${id.toHexString()}/online-orders`,
          { accepts_orders: true },
          { method: 'PATCH', token: owner.token },
        )
      ).status,
    ).toBe(200);
    const repository = state.app.get(RestaurantRepository);
    const original = repository.touchActive.bind(repository);
    const barrier = gate();
    let paused = false;
    jest.spyOn(repository, 'touchActive').mockImplementation(async (...args) => {
      if (args[0].equals(id) && !paused) {
        paused = true;
        barrier.arrive();
        await barrier.wait;
      }
      return original(...args);
    });
    const archiving = state.request(`/restaurants/${id.toHexString()}`, undefined, {
      method: 'DELETE',
      token: owner.token,
    });
    try {
      await barrier.reached;
      await state.app.get(MongoTransactionService).run(async (session) => {
        if (!(await original(id, session))) throw new Error('Expected active restaurant');
        await state.openOrder(id.toHexString(), owner.id, session);
      });
    } finally {
      barrier.release();
    }
    expect((await archiving).status).toBe(409);
    expect(
      await state.db
        .collection('orders')
        .countDocuments({ restaurant_id: id, status: 'confirmed' }),
    ).toBe(1);
    expect((await state.db.collection('restaurants').findOne({ _id: id }))?.deleted_at).toBeNull();
  }, 20_000);

  it('prevents a transaction using an old snapshot from creating an Order after archive commits', async () => {
    const owner = await state.fixture();
    const restaurant = await state.restaurant(owner);
    const id = new Types.ObjectId(string(restaurant.id));
    await state.saleableCatalog(id.toHexString());
    expect(
      (
        await state.request(
          `/restaurants/${id.toHexString()}/online-orders`,
          { accepts_orders: true },
          { method: 'PATCH', token: owner.token },
        )
      ).status,
    ).toBe(200);
    const repository = state.app.get(RestaurantRepository);
    const barrier = gate();
    const creating = state.app.get(MongoTransactionService).run(async (session) => {
      await state.db.collection('restaurants').findOne({ _id: id }, { session });
      barrier.arrive();
      await barrier.wait;
      if (!(await repository.touchActive(id, session))) return false;
      await state.openOrder(id.toHexString(), owner.id, session);
      return true;
    });
    try {
      await barrier.reached;
      const archived = await state.request(`/restaurants/${id.toHexString()}`, undefined, {
        method: 'DELETE',
        token: owner.token,
      });
      expect(archived.status).toBe(200);
    } finally {
      barrier.release();
    }
    expect(await creating).toBe(false);
    expect(await state.db.collection('orders').countDocuments({ restaurant_id: id })).toBe(0);
    expect(
      (await state.db.collection('restaurants').findOne({ _id: id }))?.deleted_at,
    ).toBeInstanceOf(Date);
  }, 20_000);
});
