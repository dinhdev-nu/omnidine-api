import { Types } from 'mongoose';
import { randomUUID } from 'node:crypto';
import { MenuCategory } from 'src/modules/menu/persistence/menu-category.schema';
import { MenuItem } from 'src/modules/menu/persistence/menu-item.schema';
import { TableRepository } from 'src/modules/tables/persistence/table.repository';
import { Table } from 'src/modules/tables/persistence/table.schema';
import { record, string } from '../../helpers/auth-test-app';
import { catalogTestApp } from '../../helpers/catalog-test-app';
import type { CatalogTestApp } from '../../helpers/catalog-test-app';

function records(value: unknown): Record<string, unknown>[] {
  if (!Array.isArray(value)) throw new Error('Expected records.');
  return value.map(record);
}

describe('POS initialization, live scope and complete operational catalog through HTTP', () => {
  let state: CatalogTestApp;
  beforeAll(async () => {
    state = await catalogTestApp();
  }, 30_000);
  beforeEach(async () => state.clearIpQuotas());
  afterEach(() => jest.restoreAllMocks());
  afterAll(async () => {
    if (state) await state.close();
  });

  it('returns only the target operational catalog and active tables with fixed Owner capabilities', async () => {
    const owner = await state.fixture();
    const restaurant = await state.restaurant(owner);
    const restaurantId = string(restaurant.id);
    const other = await state.restaurant(owner);
    const category = await state.category(owner, restaurantId);
    const hiddenCategory = await state.category(owner, restaurantId, { is_active: false });
    const otherCategory = await state.category(owner, string(other.id));
    const available = await state.item(owner, restaurantId, string(category.id));
    const unavailable = await state.item(owner, restaurantId, string(category.id), {
      is_available: false,
    });
    const archived = await state.item(owner, restaurantId, string(category.id));
    await state.item(owner, restaurantId, string(hiddenCategory.id));
    await state.item(owner, string(other.id), string(otherCategory.id));
    expect(
      (
        await state.request(
          `/restaurants/${restaurantId}/menu/items/${string(archived.id)}`,
          undefined,
          {
            method: 'DELETE',
            token: owner.token,
          },
        )
      ).status,
    ).toBe(200);
    await state.db
      .collection('menu_items')
      .updateOne(
        { _id: new Types.ObjectId(string(available.id)) },
        { $set: { image_public_id: 'internal-provider-id' } },
      );
    const table = await state.table(owner, restaurantId);
    const inactive = await state.table(owner, restaurantId);
    await state.table(owner, string(other.id));
    expect(
      (
        await state.request(
          `/restaurants/${restaurantId}/tables/${string(inactive.id)}/toggle`,
          { is_active: false },
          { method: 'PATCH', token: owner.token },
        )
      ).status,
    ).toBe(200);
    const loaded = await state.request(
      `/restaurants/${string(restaurant.slug)}/pos/init`,
      undefined,
      {
        token: owner.token,
      },
    );
    expect(loaded.status).toBe(200);
    expect(Object.keys(loaded.data).sort()).toEqual([
      'capabilities',
      'categories',
      'items',
      'membership_id',
      'receiving',
      'restaurant',
      'role',
      'tables',
    ]);
    expect(loaded.data).toMatchObject({
      role: 'owner',
      membership_id: null,
      restaurant: { id: restaurantId, currency: 'VND', timezone: 'Asia/Ho_Chi_Minh' },
      capabilities: [
        'manage_restaurant',
        'manage_menu',
        'toggle_availability',
        'manage_tables',
        'manage_staff',
        'operate_orders',
        'checkout',
        'view_report',
      ],
    });
    expect(records(loaded.data.categories).map((row) => row.id)).toEqual([category.id]);
    expect(
      records(loaded.data.items)
        .map((row) => row.id)
        .sort(),
    ).toEqual([available.id, unavailable.id].sort());
    expect(records(loaded.data.tables).map((row) => row.id)).toEqual([table.id]);
    expect(JSON.stringify(loaded.data)).not.toContain('internal-provider-id');
    expect(records(loaded.data.categories)[0]).not.toHaveProperty('__v');
  });

  it('requires current accepted membership and never gives Admin or invited accounts tenant access', async () => {
    const owner = await state.fixture();
    const staff = await state.fixture();
    const invited = await state.fixture();
    const outsider = await state.fixture();
    const admin = await state.fixture({ systemRole: 'admin' });
    const restaurant = await state.restaurant(owner);
    const restaurantId = string(restaurant.id);
    const path = `/restaurants/${string(restaurant.slug)}/pos/init`;
    await state.staff(owner, restaurantId, staff);
    expect(
      (
        await state.request(
          `/restaurants/${restaurantId}/staff`,
          { email: invited.email },
          {
            token: owner.token,
          },
        )
      ).status,
    ).toBe(201);
    expect((await state.request(path)).status).toBe(401);
    for (const actor of [invited, outsider, admin])
      expect((await state.request(path, undefined, { token: actor.token })).status).toBe(404);
    const loaded = await state.request(path, undefined, { token: staff.token });
    expect(loaded.status).toBe(200);
    expect(loaded.data).toMatchObject({
      role: 'staff',
      capabilities: ['toggle_availability', 'operate_orders', 'checkout'],
    });
    const membershipId = string(loaded.data.membership_id);
    const membership = await state.request(
      `/restaurants/${restaurantId}/staff/${membershipId}`,
      undefined,
      {
        token: owner.token,
      },
    );
    expect(membership.status).toBe(200);
    expect(
      (
        await state.request(
          `/restaurants/${restaurantId}/staff/${membershipId}/status`,
          { status: 'inactive', expected_version: membership.data.version },
          { method: 'PATCH', token: owner.token },
        )
      ).status,
    ).toBe(200);
    expect((await state.request(path, undefined, { token: staff.token })).status).toBe(404);
  });

  it('keeps receiving independent from publication and returns current closing reasons without hiding the POS', async () => {
    const owner = await state.fixture();
    const restaurant = await state.restaurant(owner);
    const restaurantId = string(restaurant.id);
    const category = await state.category(owner, restaurantId);
    const item = await state.item(owner, restaurantId, string(category.id));
    const path = `/restaurants/${string(restaurant.slug)}/pos/init`;
    expect((await state.request(path, undefined, { token: owner.token })).data.receiving).toEqual({
      can_order: false,
      reason: 'owner_closed',
    });
    expect(
      (
        await state.request(
          `/restaurants/${restaurantId}/online-orders`,
          { accepts_orders: true },
          { method: 'PATCH', token: owner.token },
        )
      ).status,
    ).toBe(200);
    const opened = await state.request(path, undefined, { token: owner.token });
    expect(opened.status).toBe(200);
    expect(opened.data.receiving).toEqual({ can_order: true, reason: null });
    expect(record(opened.data.restaurant).is_published).toBe(false);
    expect(
      (
        await state.request(
          `/restaurants/${restaurantId}/menu/items/${string(item.id)}/availability`,
          { is_available: false },
          { method: 'PATCH', token: owner.token },
        )
      ).status,
    ).toBe(200);
    const emptySale = await state.request(path, undefined, { token: owner.token });
    expect(emptySale.data.receiving).toEqual({ can_order: false, reason: 'no_saleable_items' });
    expect(records(emptySale.data.items)).toHaveLength(1);
    await state.db
      .collection('restaurants')
      .updateOne(
        { _id: new Types.ObjectId(restaurantId) },
        { $set: { platform_status: 'suspended', platform_status_reason: 'Review' } },
      );
    const suspended = await state.request(path, undefined, { token: owner.token });
    expect(suspended.status).toBe(200);
    expect(suspended.data.receiving).toEqual({ can_order: false, reason: 'suspended' });
    expect(suspended.data.capabilities).toContain('checkout');
    expect(records(suspended.data.items)).toHaveLength(1);
  });

  it('denies POS access after archive while retaining the separate Owner history route', async () => {
    const owner = await state.fixture();
    const staff = await state.fixture();
    const restaurant = await state.restaurant(owner);
    const restaurantId = string(restaurant.id);
    await state.staff(owner, restaurantId, staff);
    expect(
      (
        await state.request(`/restaurants/${restaurantId}`, undefined, {
          method: 'DELETE',
          token: owner.token,
        })
      ).status,
    ).toBe(200);
    const path = `/restaurants/${string(restaurant.slug)}/pos/init`;
    const archived = await state.request(path, undefined, { token: owner.token });
    expect(archived.status).toBe(403);
    expect(archived.body.details).toMatchObject({ reason: 'RESTAURANT_ARCHIVED' });
    expect((await state.request(path, undefined, { token: staff.token })).status).toBe(404);
    expect(
      (await state.request(`/restaurants/${restaurantId}`, undefined, { token: owner.token }))
        .status,
    ).toBe(200);
  });

  it('returns every active category, item and table instead of silently applying pagination limits', async () => {
    const owner = await state.fixture();
    const restaurant = await state.restaurant(owner);
    const restaurantId = new Types.ObjectId(string(restaurant.id));
    const categories = await state.db.model<MenuCategory>(MenuCategory.name).insertMany(
      Array.from({ length: 101 }, (_, index) => ({
        restaurant_id: restaurantId,
        name: `Category ${index}`,
        sort_order: index,
      })),
    );
    const category = categories[0];
    if (!category) throw new Error('Expected category fixture.');
    await state.db.model<MenuItem>(MenuItem.name).insertMany(
      Array.from({ length: 105 }, (_, index) => ({
        restaurant_id: restaurantId,
        category_id: category._id,
        name: `Item ${index}`,
        base_price: 10_000,
        sort_order: index,
      })),
    );
    await state.db.model<Table>(Table.name).insertMany(
      Array.from({ length: 101 }, (_, index) => ({
        restaurant_id: restaurantId,
        table_number: `Table ${index.toString().padStart(3, '0')}`,
        capacity: 4,
        qr_code: randomUUID(),
      })),
    );
    const loaded = await state.request(
      `/restaurants/${string(restaurant.slug)}/pos/init`,
      undefined,
      {
        token: owner.token,
      },
    );
    expect(loaded.status).toBe(200);
    expect(records(loaded.data.categories)).toHaveLength(101);
    expect(records(loaded.data.items)).toHaveLength(105);
    expect(records(loaded.data.tables)).toHaveLength(101);
    expect(records(loaded.data.categories).map((row) => row.sort_order)).toEqual(
      Array.from({ length: 101 }, (_, index) => index),
    );
    expect(records(loaded.data.items).map((row) => row.sort_order)).toEqual(
      Array.from({ length: 105 }, (_, index) => index),
    );
  });

  it('rejects unknown query and invalid slug and reports dependency failure instead of empty success', async () => {
    const owner = await state.fixture();
    const restaurant = await state.restaurant(owner);
    const path = `/restaurants/${string(restaurant.slug)}/pos/init`;
    expect((await state.request(`${path}?page=1`, undefined, { token: owner.token })).status).toBe(
      400,
    );
    expect(
      (await state.request('/restaurants/INVALID/pos/init', undefined, { token: owner.token }))
        .status,
    ).toBe(400);
    expect(
      (
        await state.request('/restaurants/nonexistent-restaurant/pos/init', undefined, {
          token: owner.token,
        })
      ).status,
    ).toBe(404);
    jest
      .spyOn(state.app.get(TableRepository), 'listActiveInRestaurant')
      .mockRejectedValueOnce(new Error('Read failed.'));
    const failed = await state.request(path, undefined, { token: owner.token });
    expect(failed.status).toBe(503);
    expect(failed.body.details).toMatchObject({ reason: 'DEPENDENCY_UNAVAILABLE' });
    expect(failed.body).not.toHaveProperty('data');
  });
});
