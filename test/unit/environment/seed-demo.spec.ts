import { isUUID } from 'class-validator';
import { Types } from 'mongoose';
import { fingerprintPosOrder } from 'src/modules/orders/domain/order-fingerprint';
import { seedPassword } from '../../../scripts/bootstrap-admin';
import { demoTenants } from '../../../scripts/seed-demo';

describe('local demo fixtures', () => {
  const ownerA = new Types.ObjectId();
  const ownerB = new Types.ObjectId();
  const staff = new Types.ObjectId();
  const now = new Date('2026-12-11T17:00:00.000Z');

  it('requires explicit credentials with the same Unicode and byte limits as registration', () => {
    const key = 'OMNIDINE_ADMIN_PASSWORD';
    expect(() => seedPassword(key, {})).toThrow(key);
    for (const invalid of ['🔑'.repeat(7), 'x'.repeat(65), '🔑'.repeat(19)]) {
      expect(() => seedPassword(key, { [key]: invalid })).toThrow(key);
    }
    const valid = ' ' + '🔑'.repeat(17) + ' ';
    expect(seedPassword(key, { [key]: valid })).toBe(valid);
  });

  it('keeps ownership, accepted and pending memberships, catalog and QR scoped to each tenant', () => {
    const { restaurants, memberships, categories, items, tables } = demoTenants(
      ownerA,
      ownerB,
      staff,
      now,
    );
    const [a1, a2, b1] = restaurants;
    expect([a1.owner_id, a2.owner_id, b1.owner_id]).toEqual([ownerA, ownerA, ownerB]);
    expect(memberships).toMatchObject([
      {
        user_id: staff,
        restaurant_id: a1._id,
        status: 'active',
        accepted_at: now,
        responded_at: now,
        status_changed_by_user_id: staff,
        __v: 1,
      },
      {
        user_id: staff,
        restaurant_id: b1._id,
        status: 'pending',
        accepted_at: null,
        responded_at: null,
        status_changed_by_user_id: ownerB,
        __v: 0,
      },
    ]);
    for (const restaurant of restaurants) {
      const category = categories.find((c) => c.restaurant_id.equals(restaurant._id));
      const menu = items.filter((item) => item.restaurant_id.equals(restaurant._id));
      expect(menu.length).toBeGreaterThan(0);
      for (const item of menu) expect(item.category_id).toEqual(category?._id);
      expect(tables.some((table) => table.restaurant_id.equals(restaurant._id))).toBe(true);
    }
    expect(
      tables.filter((table) => table.restaurant_id.equals(a1._id)).map((t) => t.table_number),
    ).toEqual(['T1', 'T2']);
    expect(new Set(tables.map((table) => table.qr_code)).size).toBe(tables.length);
    for (const table of tables) {
      expect(isUUID(table.qr_code, '4')).toBe(true);
      expect(table).toMatchObject({ status: 'available', active_order_id: null, is_active: true });
    }
  });

  it('uses real A1 snapshots and replay fingerprints without occupying a table', () => {
    const { restaurants, orders, items } = demoTenants(ownerA, ownerB, staff, now);
    const a1 = restaurants[0];
    expect(orders.map((order) => order.total_amount)).toEqual([100_000, 30_000]);
    for (const [index, actor] of [ownerA, staff].entries()) {
      const order = orders[index];
      const item = items[index];
      const quantity = index === 0 ? 2 : 1;
      expect(item.restaurant_id).toEqual(a1._id);
      expect(order.order_number).toMatch(/^ORD-20261212-[A-F0-9]{10}$/u);
      expect(order).toMatchObject({
        restaurant_id: a1._id,
        order_type: 'takeaway',
        source: 'pos',
        table_id: null,
        status: 'confirmed',
        payment_status: 'unpaid',
        created_by_user_id: actor,
        confirmed_by_user_id: actor,
        items: [
          { menu_item_id: item._id, unit_price: item.base_price, quantity, status: 'pending' },
        ],
      });
      expect(order.request_fingerprint).toBe(
        fingerprintPosOrder({
          actorId: actor.toHexString(),
          restaurantId: a1._id.toHexString(),
          orderType: 'takeaway',
          items: [{ menu_item_id: item._id.toHexString(), quantity }],
        }),
      );
    }
  });
});
