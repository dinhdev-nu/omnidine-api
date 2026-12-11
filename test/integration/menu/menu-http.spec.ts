import { Types } from 'mongoose';
import { RestaurantRepository } from 'src/modules/restaurants/persistence/restaurant.repository';
import { record, string } from '../../helpers/auth-test-app';
import { catalogTestApp, rows } from '../../helpers/catalog-test-app';
import type { CatalogTestApp } from '../../helpers/catalog-test-app';
import { gate } from '../../helpers/tenant-test-app';

describe('Menu catalog, tenant authorization and public projection through real HTTP', () => {
  let state: CatalogTestApp;
  beforeAll(async () => {
    state = await catalogTestApp();
  }, 30_000);
  beforeEach(async () => {
    await state.clearIpQuotas();
  });
  afterEach(() => jest.restoreAllMocks());
  afterAll(async () => {
    if (state) await state.close();
  });

  it('creates canonical categories and items, preserves nullable PATCH and paginates by sort order with an ID tie-break', async () => {
    const owner = await state.fixture();
    const restaurantId = string((await state.restaurant(owner)).id);
    const categories: Record<string, unknown>[] = [];
    for (const sortOrder of [9, 1, 1])
      categories.push(
        await state.category(owner, restaurantId, {
          name: `Category ${sortOrder}`,
          sort_order: sortOrder,
        }),
      );
    const categoryPath = `/restaurants/${restaurantId}/menu/categories`;
    const first = await state.request(`${categoryPath}?limit=2`, undefined, { token: owner.token });
    expect(first.status).toBe(200);
    const expected = categories
      .filter((category) => category.sort_order === 1)
      .map((category) => string(category.id))
      .sort();
    expect(rows(first.data).map((category) => category.id)).toEqual(expected);
    expect(first.data.pagination).toMatchObject({ total: 3, total_pages: 2, page: 1, limit: 2 });
    expect(
      rows(
        (await state.request(`${categoryPath}?limit=2&page=2`, undefined, { token: owner.token }))
          .data,
      ).map((category) => category.id),
    ).toEqual([categories[0].id]);
    const category = categories[0];
    expect(category).toMatchObject({ description: null, is_active: true });
    const changed = await state.request(
      `${categoryPath}/${string(category.id)}`,
      { description: 'Detail', sort_order: 0 },
      { method: 'PATCH', token: owner.token },
    );
    expect(changed.status).toBe(200);
    expect(changed.data).toMatchObject({
      description: 'Detail',
      sort_order: 0,
      name: category.name,
    });
    expect(
      (
        await state.request(
          `${categoryPath}/${string(category.id)}`,
          { description: null },
          { method: 'PATCH', token: owner.token },
        )
      ).data.description,
    ).toBeNull();
    const item = await state.item(owner, restaurantId, string(category.id), {
      name: '😀'.repeat(150),
      description: 'Item detail',
    });
    expect(item).toMatchObject({
      category_id: category.id,
      base_price: 10_000,
      is_available: true,
      sort_order: 0,
      image_url: null,
      deleted_at: null,
    });
    expect(item).not.toHaveProperty('image_public_id');
    const patched = await state.request(
      `/restaurants/${restaurantId}/menu/items/${string(item.id)}`,
      { description: null, sort_order: 0, is_available: false },
      { method: 'PATCH', token: owner.token },
    );
    expect(patched.status).toBe(200);
    expect(patched.data).toMatchObject({
      description: null,
      sort_order: 0,
      is_available: false,
      name: item.name,
      base_price: 10_000,
    });
    expect(
      rows(
        (
          await state.request(
            `/restaurants/${restaurantId}/menu/items?is_available=false`,
            undefined,
            { token: owner.token },
          )
        ).data,
      ).map((value) => value.id),
    ).toEqual([item.id]);
  });

  it('allows accepted Staff to read and set availability only, hides foreign children and grants no Admin tenant bypass', async () => {
    const owner = await state.fixture();
    const otherOwner = await state.fixture();
    const staff = await state.fixture();
    const admin = await state.fixture({ systemRole: 'admin' });
    const restaurantId = string((await state.restaurant(owner)).id);
    const otherId = string((await state.restaurant(otherOwner)).id);
    const category = await state.category(owner, restaurantId);
    const foreignCategory = await state.category(otherOwner, otherId);
    const item = await state.item(owner, restaurantId, string(category.id));
    const itemPath = `/restaurants/${restaurantId}/menu/items/${string(item.id)}`;
    await state.staff(owner, restaurantId, staff);
    for (const path of [
      `/restaurants/${restaurantId}/menu/categories`,
      `/restaurants/${restaurantId}/menu/items`,
      itemPath,
    ])
      expect((await state.request(path, undefined, { token: staff.token })).status).toBe(200);
    for (const value of [false, false, true]) {
      const result = await state.request(
        `${itemPath}/availability`,
        { is_available: value },
        { method: 'PATCH', token: staff.token },
      );
      expect(result.status).toBe(200);
      expect(result.data.is_available).toBe(value);
    }
    for (const extra of [
      { base_price: 1 },
      { name: 'Override' },
      { category_id: foreignCategory.id },
    ])
      expect(
        (
          await state.request(
            `${itemPath}/availability`,
            { is_available: false, ...extra },
            { method: 'PATCH', token: staff.token },
          )
        ).status,
      ).toBe(400);
    for (const operation of [
      {
        path: `/restaurants/${restaurantId}/menu/categories`,
        method: 'POST',
        body: { name: 'Denied' },
      },
      {
        path: `/restaurants/${restaurantId}/menu/categories/${string(category.id)}`,
        method: 'PATCH',
        body: { name: 'Denied' },
      },
      {
        path: `/restaurants/${restaurantId}/menu/categories/${string(category.id)}`,
        method: 'DELETE',
      },
      {
        path: `/restaurants/${restaurantId}/menu/items`,
        method: 'POST',
        body: { name: 'Denied', category_id: category.id, base_price: 1 },
      },
      { path: itemPath, method: 'PATCH', body: { base_price: 1 } },
      { path: itemPath, method: 'DELETE' },
    ])
      expect(
        (
          await state.request(operation.path, operation.body, {
            method: operation.method,
            token: staff.token,
          })
        ).status,
      ).toBe(403);
    for (const actor of [otherOwner, admin])
      expect((await state.request(itemPath, undefined, { token: actor.token })).status).toBe(404);
    expect(
      (
        await state.request(`/restaurants/${otherId}/menu/items/${string(item.id)}`, undefined, {
          token: otherOwner.token,
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await state.request(
          `/restaurants/${restaurantId}/menu/items`,
          { name: 'Foreign parent', category_id: foreignCategory.id, base_price: 1 },
          { token: owner.token },
        )
      ).status,
    ).toBe(404);
    expect(
      (
        await state.request(
          itemPath,
          { category_id: foreignCategory.id },
          { method: 'PATCH', token: owner.token },
        )
      ).status,
    ).toBe(404);
    expect(
      (
        await state.request(
          `/restaurants/${restaurantId}/menu/items?category_id=${string(foreignCategory.id)}`,
          undefined,
          { token: owner.token },
        )
      ).status,
    ).toBe(404);
    expect((await state.request(itemPath, undefined, { token: owner.token })).data).toMatchObject({
      category_id: category.id,
      name: item.name,
      base_price: 10_000,
      is_available: true,
    });
  });

  it('rejects invalid prices, field injection and unknown query input before any catalog write', async () => {
    const owner = await state.fixture();
    const restaurantId = string((await state.restaurant(owner)).id);
    const category = await state.category(owner, restaurantId);
    const path = `/restaurants/${restaurantId}/menu/items`;
    for (const input of [
      { base_price: 0 },
      { base_price: -1 },
      { base_price: 1.5 },
      { base_price: Number.MAX_SAFE_INTEGER + 1 },
      { name: '' },
      { name: '😀'.repeat(151) },
      { category_id: 'bad-id' },
      { category_id: null },
      { restaurant_id: restaurantId },
      { source: 'qr' },
      { image_url: 'https://example.test/forbidden.png' },
      { sort_order: -1 },
      { is_available: null },
    ])
      expect(
        (
          await state.request(
            path,
            { name: 'Invalid', category_id: category.id, base_price: 10_000, ...input },
            { token: owner.token },
          )
        ).status,
      ).toBe(400);
    const item = await state.item(owner, restaurantId, string(category.id), {
      name: 'Literal [.* query',
    });
    const itemPath = `${path}/${string(item.id)}`;
    for (const body of [
      {},
      { base_price: null },
      { name: null },
      { image_public_id: 'private' },
      { created_by_user_id: owner.id.toHexString() },
    ])
      expect(
        (await state.request(itemPath, body, { method: 'PATCH', token: owner.token })).status,
      ).toBe(400);
    for (const query of [
      'unknown=1',
      'is_available=1',
      'is_available=no',
      'page=0',
      'limit=101',
      'category_id=bad',
      'archived=invalid',
    ])
      expect(
        (await state.request(`${path}?${query}`, undefined, { token: owner.token })).status,
      ).toBe(400);
    expect(
      (await state.request(`${itemPath}?unknown=1`, undefined, { token: owner.token })).status,
    ).toBe(400);
    expect(
      (
        await state.request(
          `${path}?unknown=1`,
          { name: 'Rejected query', category_id: category.id, base_price: 1 },
          { token: owner.token },
        )
      ).status,
    ).toBe(400);
    expect(
      rows(
        (
          await state.request(`${path}?q=${encodeURIComponent('[.*')}`, undefined, {
            token: owner.token,
          })
        ).data,
      ).map((value) => value.id),
    ).toEqual([item.id]);
    expect(
      await state.db
        .collection('menu_items')
        .countDocuments({ restaurant_id: new Types.ObjectId(restaurantId) }),
    ).toBe(1);
    expect((await state.request(itemPath, undefined, { token: owner.token })).data).toEqual(item);
  });

  it('archives items without rewriting Order snapshots and deletes categories only after all live items are gone', async () => {
    const owner = await state.fixture();
    const staff = await state.fixture();
    const restaurantId = string((await state.restaurant(owner)).id);
    const category = await state.category(owner, restaurantId);
    const item = await state.item(owner, restaurantId, string(category.id));
    await state.staff(owner, restaurantId, staff);
    const orderId = await state.openOrder(restaurantId, owner.id, { item });
    const categoryPath = `/restaurants/${restaurantId}/menu/categories/${string(category.id)}`;
    const itemPath = `/restaurants/${restaurantId}/menu/items/${string(item.id)}`;
    expect(
      (await state.request(categoryPath, undefined, { method: 'DELETE', token: owner.token }))
        .status,
    ).toBe(409);
    expect(
      (
        await state.request(
          itemPath,
          { name: 'Renamed dish', base_price: 50_000 },
          { method: 'PATCH', token: owner.token },
        )
      ).status,
    ).toBe(200);
    const archived = await state.request(itemPath, undefined, {
      method: 'DELETE',
      token: owner.token,
    });
    expect(archived.status).toBe(200);
    expect(archived.data.deleted_at).toEqual(expect.any(String));
    expect((await state.request(itemPath, undefined, { token: owner.token })).status).toBe(200);
    expect((await state.request(itemPath, undefined, { token: staff.token })).status).toBe(404);
    expect(
      rows(
        (
          await state.request(`/restaurants/${restaurantId}/menu/items`, undefined, {
            token: owner.token,
          })
        ).data,
      ),
    ).toEqual([]);
    expect(
      rows(
        (
          await state.request(`/restaurants/${restaurantId}/menu/items?archived=only`, undefined, {
            token: owner.token,
          })
        ).data,
      ).map((value) => value.id),
    ).toEqual([item.id]);
    expect(
      (
        await state.request(`/restaurants/${restaurantId}/menu/items?archived=all`, undefined, {
          token: staff.token,
        })
      ).status,
    ).toBe(403);
    expect(
      (await state.request(categoryPath, undefined, { method: 'DELETE', token: owner.token }))
        .status,
    ).toBe(200);
    expect(
      await state.db
        .collection('menu_categories')
        .countDocuments({ _id: new Types.ObjectId(string(category.id)) }),
    ).toBe(0);
    expect(
      await state.db
        .collection('menu_items')
        .countDocuments({ _id: new Types.ObjectId(string(item.id)) }),
    ).toBe(1);
    expect(await state.db.collection('orders').findOne({ _id: orderId })).toMatchObject({
      total_amount: 10_000,
      items: [expect.objectContaining({ item_name: item.name, unit_price: 10_000 })],
    });
  });

  it('returns the complete public catalog with unavailable items and only canonical public fields', async () => {
    const owner = await state.fixture();
    const restaurant = await state.restaurant(owner);
    const restaurantId = string(restaurant.id);
    const category = await state.category(owner, restaurantId);
    const hidden = await state.category(owner, restaurantId, {
      name: 'Hidden category',
      is_active: false,
    });
    await state.item(owner, restaurantId, string(category.id));
    const unavailable = await state.item(owner, restaurantId, string(category.id), {
      name: 'Sold out',
      is_available: false,
    });
    const archived = await state.item(owner, restaurantId, string(category.id), {
      name: 'Archived',
    });
    await state.item(owner, restaurantId, string(hidden.id), { name: 'Hidden dish' });
    await state.request(
      `/restaurants/${restaurantId}/menu/items/${string(archived.id)}`,
      undefined,
      { method: 'DELETE', token: owner.token },
    );
    const publicPath = `/public/restaurants/${string(restaurant.slug)}/menu`;
    expect((await state.request(publicPath)).status).toBe(404);
    expect(
      (
        await state.request(
          `/restaurants/${restaurantId}/publish`,
          { is_published: true },
          { method: 'PATCH', token: owner.token },
        )
      ).status,
    ).toBe(200);
    const now = new Date();
    await state.db.collection('menu_items').insertMany(
      Array.from({ length: 105 }, (_, index) => ({
        restaurant_id: new Types.ObjectId(restaurantId),
        category_id: new Types.ObjectId(string(category.id)),
        name: `Bulk ${index}`,
        description: null,
        base_price: 1,
        image_url: null,
        image_public_id: 'private-provider-id',
        is_available: true,
        sort_order: index + 1,
        deleted_at: null,
        created_at: now,
        updated_at: now,
        __v: 0,
      })),
    );
    const result = await state.request(publicPath);
    expect(result.status).toBe(200);
    expect(Object.keys(result.data).sort()).toEqual(['categories', 'items', 'restaurant']);
    if (!Array.isArray(result.data.categories) || !Array.isArray(result.data.items))
      throw new Error('Expected public catalog arrays.');
    expect(result.data.categories.map((value: unknown) => record(value).id)).toEqual([category.id]);
    expect(result.data.items).toHaveLength(107);
    expect(
      result.data.items.map(record).find((value) => value.id === unavailable.id),
    ).toMatchObject({ is_available: false });
    for (const value of result.data.items.map(record))
      expect(Object.keys(value).sort()).toEqual([
        'base_price',
        'category_id',
        'description',
        'id',
        'image_url',
        'is_available',
        'name',
        'sort_order',
      ]);
    for (const value of result.data.categories.map(record))
      expect(Object.keys(value).sort()).toEqual(['description', 'id', 'name', 'sort_order']);
    expect(Object.keys(record(result.data.restaurant)).sort()).toEqual([
      'address',
      'city',
      'currency',
      'description',
      'id',
      'logo_url',
      'name',
      'operating_hours',
      'ordering',
      'phone',
      'service_charge_rate',
      'slug',
      'tax_rate',
    ]);
    expect(JSON.stringify(result.body)).not.toContain('private-provider-id');
    expect((await state.request(`${publicPath}?unknown=1`)).status).toBe(400);
  });

  it('reports public ordering from current flags and saleable catalog while treating hours as display data', async () => {
    const owner = await state.fixture();
    const restaurant = await state.restaurant(owner);
    const id = string(restaurant.id);
    const category = await state.category(owner, id);
    await state.item(owner, id, string(category.id));
    await state.request(
      `/restaurants/${id}/publish`,
      { is_published: true },
      { method: 'PATCH', token: owner.token },
    );
    const profile = `/public/restaurants/${string(restaurant.slug)}`;
    const menu = `${profile}/menu`;
    for (const path of [profile, menu]) {
      const result = await state.request(path);
      const data = path === menu ? record(result.data.restaurant) : result.data;
      expect(data.ordering).toEqual({ can_order: false, reason: 'owner_closed' });
    }
    await state.request(
      `/restaurants/${id}/online-orders`,
      { accepts_orders: true },
      { method: 'PATCH', token: owner.token },
    );
    await state.request(
      `/restaurants/${id}`,
      { operating_hours: [{ day: 0, is_closed: true }] },
      { method: 'PATCH', token: owner.token },
    );
    expect((await state.request(profile)).data.ordering).toEqual({ can_order: true, reason: null });
    await state.db
      .collection('restaurants')
      .updateOne({ _id: new Types.ObjectId(id) }, { $set: { platform_status: 'suspended' } });
    expect((await state.request(profile)).data.ordering).toEqual({
      can_order: false,
      reason: 'suspended',
    });
    expect((await state.request(menu)).status).toBe(200);
    await state.db
      .collection('restaurants')
      .updateOne({ _id: new Types.ObjectId(id) }, { $set: { platform_status: 'active' } });
    await state.request(
      `/restaurants/${id}/menu/categories/${string(category.id)}`,
      { is_active: false },
      { method: 'PATCH', token: owner.token },
    );
    expect((await state.request(profile)).data.ordering).toEqual({
      can_order: false,
      reason: 'no_saleable_items',
    });
    await state.request(
      `/restaurants/${id}/publish`,
      { is_published: false },
      { method: 'PATCH', token: owner.token },
    );
    for (const path of [profile, menu]) expect((await state.request(path)).status).toBe(404);
    expect(
      (await state.request(`/restaurants/${id}`, undefined, { token: owner.token })).data
        .accepts_orders,
    ).toBe(true);
  });

  it.each(['create', 'move'] as const)(
    'prevents a %s from leaving a live item in a category deleted on another transaction snapshot',
    async (operation) => {
      const owner = await state.fixture();
      const restaurantId = string((await state.restaurant(owner)).id);
      const target = await state.category(owner, restaurantId);
      const source = await state.category(owner, restaurantId);
      const item =
        operation === 'move' ? await state.item(owner, restaurantId, string(source.id)) : null;
      const repository = state.app.get(RestaurantRepository);
      const original = repository.touchActive.bind(repository);
      const barrier = gate();
      let blocked = false;
      jest.spyOn(repository, 'touchActive').mockImplementation(async (...args) => {
        if (!blocked && args[0].toHexString() === restaurantId) {
          blocked = true;
          barrier.arrive();
          await barrier.wait;
        }
        return original(...args);
      });
      const writing = item
        ? state.request(
            `/restaurants/${restaurantId}/menu/items/${string(item.id)}`,
            { category_id: target.id },
            { method: 'PATCH', token: owner.token },
          )
        : state.request(
            `/restaurants/${restaurantId}/menu/items`,
            { category_id: target.id, name: 'Racing item', base_price: 1 },
            { token: owner.token },
          );
      try {
        await barrier.reached;
        expect(
          (
            await state.request(
              `/restaurants/${restaurantId}/menu/categories/${string(target.id)}`,
              undefined,
              { method: 'DELETE', token: owner.token },
            )
          ).status,
        ).toBe(200);
      } finally {
        barrier.release();
      }
      expect((await writing).status).toBe(404);
      expect(
        await state.db.collection('menu_items').countDocuments({
          restaurant_id: new Types.ObjectId(restaurantId),
          category_id: new Types.ObjectId(string(target.id)),
          deleted_at: null,
        }),
      ).toBe(0);
      if (item)
        expect(
          (
            await state.request(
              `/restaurants/${restaurantId}/menu/items/${string(item.id)}`,
              undefined,
              { token: owner.token },
            )
          ).data.category_id,
        ).toBe(source.id);
    },
    20_000,
  );

  it.each(['create', 'move'] as const)(
    'rejects deletion after a concurrent item %s wins the category write guard',
    async (operation) => {
      const owner = await state.fixture();
      const restaurantId = string((await state.restaurant(owner)).id);
      const target = await state.category(owner, restaurantId);
      const source = await state.category(owner, restaurantId);
      const item =
        operation === 'move' ? await state.item(owner, restaurantId, string(source.id)) : null;
      const repository = state.app.get(RestaurantRepository);
      const original = repository.touchActive.bind(repository);
      const barrier = gate();
      let blocked = false;
      jest.spyOn(repository, 'touchActive').mockImplementation(async (...args) => {
        if (!blocked && args[0].toHexString() === restaurantId) {
          blocked = true;
          barrier.arrive();
          await barrier.wait;
        }
        return original(...args);
      });
      const deleting = state.request(
        `/restaurants/${restaurantId}/menu/categories/${string(target.id)}`,
        undefined,
        { method: 'DELETE', token: owner.token },
      );
      try {
        await barrier.reached;
        const written = item
          ? await state.request(
              `/restaurants/${restaurantId}/menu/items/${string(item.id)}`,
              { category_id: target.id },
              { method: 'PATCH', token: owner.token },
            )
          : await state.request(
              `/restaurants/${restaurantId}/menu/items`,
              { category_id: target.id, name: 'Racing item', base_price: 1 },
              { token: owner.token },
            );
        expect(written.status).toBe(item ? 200 : 201);
      } finally {
        barrier.release();
      }
      expect((await deleting).status).toBe(409);
      expect(
        await state.db
          .collection('menu_categories')
          .countDocuments({ _id: new Types.ObjectId(string(target.id)) }),
      ).toBe(1);
      expect(
        await state.db.collection('menu_items').countDocuments({
          restaurant_id: new Types.ObjectId(restaurantId),
          category_id: new Types.ObjectId(string(target.id)),
          deleted_at: null,
        }),
      ).toBe(1);
    },
    20_000,
  );
});
