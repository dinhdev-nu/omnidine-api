import { isUUID } from 'class-validator';
import { model, Types } from 'mongoose';
import {
  fingerprintPosOrder,
  fingerprintQrOrder,
  hashQrToken,
} from 'src/modules/orders/domain/order-fingerprint';
import { OrderSchema } from 'src/modules/orders/persistence/order.schema';
import { PaymentSchema } from 'src/modules/payments/persistence/payment.schema';
import { seedPassword } from '../../../scripts/bootstrap-admin';
import { demoEmails, demoTenants } from '../../../scripts/seed-demo';

describe('local demo fixtures', () => {
  const user = (name: string) => ({ _id: new Types.ObjectId(), full_name: name });
  const actors = {
    ownerA: user('A'),
    ownerB: user('B'),
    staffA: user('S'),
    staffB: user('B1 staff'),
    extra: user('C'),
  };
  const {
    ownerA: { _id: ownerA },
    ownerB: { _id: ownerB },
    staffA: { _id: staff },
  } = actors;
  const now = new Date('2026-12-11T17:00:00.000Z');
  const { restaurants, memberships, categories, items, tables, orders, payments } = demoTenants(
    actors,
    now,
  );
  const [a1, a2, b1] = restaurants;

  it('requires explicit credentials with the same Unicode and byte limits as registration', () => {
    const key = 'OMNIDINE_ADMIN_PASSWORD';
    expect(() => seedPassword(key, {})).toThrow(key);
    for (const invalid of ['🔑'.repeat(7), 'x'.repeat(65), '🔑'.repeat(19)]) {
      expect(() => seedPassword(key, { [key]: invalid })).toThrow(key);
    }
    const valid = ' ' + '🔑'.repeat(17) + ' ';
    expect(seedPassword(key, { [key]: valid })).toBe(valid);
  });

  it('normalizes custom emails like login and rejects collisions before seeding', () => {
    expect(demoEmails({})).toEqual({
      ownerA: 'owner-a@omnidine.test',
      ownerB: 'owner-b@omnidine.test',
      staffA: 'staff@omnidine.test',
      staffB: 'staff-b@omnidine.test',
    });
    expect(demoEmails({ OMNIDINE_SEED_OWNER_A_EMAIL: ' UserA@Example.TEST ' }).ownerA).toBe(
      'usera@example.test',
    );
    for (const email of ['invalid', '', 'ADMIN@omnidine.test', 'staff@omnidine.test']) {
      expect(() => demoEmails({ OMNIDINE_SEED_OWNER_A_EMAIL: email })).toThrow('distinct email');
    }
    expect(() =>
      demoEmails({
        OMNIDINE_SEED_STAFF_A_EMAIL: 'same@example.test',
        OMNIDINE_SEED_STAFF_B_EMAIL: 'Same@example.test',
      }),
    ).toThrow('distinct email');
  });

  it('keeps ownership, accepted and pending memberships, catalog and QR scoped to each tenant', () => {
    expect([a1.owner_id, a2.owner_id, b1.owner_id]).toEqual([ownerA, ownerA, ownerB]);
    expect(memberships.slice(0, 2)).toMatchObject([
      {
        user_id: staff,
        restaurant_id: a1._id,
        status: 'active',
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
    expect(memberships[0].accepted_at).toBeInstanceOf(Date);
    expect(memberships[0].accepted_at).toEqual(memberships[0].responded_at);
    expect(
      memberships.find((m) => m.restaurant_id.equals(b1._id) && m.user_id.equals(actors.staffB._id))
        ?.status,
    ).toBe('active');
    const inactive = memberships.find((m) => m.status === 'inactive');
    expect(inactive?.accepted_at).toBeInstanceOf(Date);
    expect(inactive?.__v).toBe(2);
    const declined = memberships.find((m) => m.status === 'declined');
    expect(declined?.accepted_at).toBeNull();
    expect(declined?.responded_at).toBeInstanceOf(Date);
    for (const restaurant of restaurants) {
      const categoryIds = categories
        .filter((c) => c.restaurant_id.equals(restaurant._id))
        .map((c) => c._id);
      const menu = items.filter((item) => item.restaurant_id.equals(restaurant._id));
      expect(menu.length).toBeGreaterThan(0);
      for (const item of menu) expect(categoryIds).toContainEqual(item.category_id);
      expect(tables.some((table) => table.restaurant_id.equals(restaurant._id))).toBe(true);
    }
    expect(
      tables
        .filter((t) => t.restaurant_id.equals(a1._id) && t.is_active && t.status === 'available')
        .map((t) => t.table_number),
    ).toEqual(expect.arrayContaining(['T1', 'T2']));
    expect(items.some((item) => !item.is_available)).toBe(true);
    expect(tables.some((table) => !table.is_active)).toBe(true);
    expect(new Set(tables.map((table) => table.qr_code)).size).toBe(tables.length);
    for (const table of tables) {
      expect(isUUID(table.qr_code, '4')).toBe(true);
      const open = orders.filter(
        (o) =>
          o.table_id?.equals(table._id) && (o.status === 'pending' || o.status === 'confirmed'),
      );
      if (table.status === 'available') {
        expect(table.active_order_id).toBeNull();
        expect(open).toHaveLength(0);
      } else {
        expect(table.is_active).toBe(true);
        expect(open).toMatchObject([
          { _id: table.active_order_id, restaurant_id: table.restaurant_id },
        ]);
      }
    }
  });

  it('uses real A1 snapshots and replay fingerprints without occupying a table', () => {
    expect(orders.slice(0, 2).map((order) => order.total_amount)).toEqual([100_000, 30_000]);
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

  it('binds QR replay to the original table, items and immutable acknowledgment', () => {
    const qr = orders.find((o) => o.source === 'qr');
    const table = tables.find((t) => t._id.equals(qr?.table_id));
    if (!qr || !table) throw new Error('Missing QR order or table');
    expect(qr).toMatchObject({
      status: 'pending',
      created_by_user_id: null,
      confirmed_by_user_id: null,
      qr_token_hash: hashQrToken(table.qr_code),
      request_fingerprint: fingerprintQrOrder({
        qrCode: table.qr_code,
        items: qr.items.map((i) => ({
          menu_item_id: i.menu_item_id.toHexString(),
          quantity: i.quantity,
        })),
      }),
      creation_ack_snapshot: {
        id: qr._id,
        table: qr.table_snapshot,
        status: 'pending',
        total_amount: qr.total_amount,
        currency: 'VND',
        created_at: qr.created_at,
      },
    });
  });

  it('keeps 30 local business days of reconciled sales, even at midnight in Vietnam', () => {
    const Order = model('DemoOrder', OrderSchema);
    const Payment = model('DemoPayment', PaymentSchema);
    const days = new Set<string>();
    expect(orders.some((o) => o.restaurant_id.equals(a2._id))).toBe(false);
    expect(orders.some((o) => o.status === 'cancelled')).toBe(true);
    expect(new Set(orders.map((o) => o.discount_type))).toEqual(
      new Set(['none', 'fixed', 'percent']),
    );
    expect(new Set(payments.map((p) => p.method))).toEqual(new Set(['cash', 'banking_transfer']));
    expect(payments.length).toBe(orders.filter((o) => o.status === 'completed').length);
    for (const order of orders) {
      expect(new Order(order).validateSync()).toBeUndefined();
      expect(order.updated_at.getTime()).toBeLessThanOrEqual(now.getTime());
      for (const item of order.items) {
        expect(items.find((i) => i._id.equals(item.menu_item_id))?.restaurant_id).toEqual(
          order.restaurant_id,
        );
      }
      if (order.status !== 'completed') {
        expect(order).toMatchObject({ payment_status: 'unpaid', payment_id: null });
        continue;
      }
      const payment = payments.find((p) => p._id.equals(order.payment_id));
      if (!payment) throw new Error('Missing payment');
      expect(new Payment(payment).validateSync()).toBeUndefined();
      expect(order.payment_status).toBe('paid');
      expect(order.items.every((item) => item.status === 'served')).toBe(true);
      expect(payment).toMatchObject({
        restaurant_id: order.restaurant_id,
        order_id: order._id,
        amount: order.total_amount,
        processed_at: order.completed_at,
        receipt_snapshot: {
          order_id: order._id,
          payment_id: payment._id,
          restaurant: { id: order.restaurant_id },
          table: order.table_snapshot,
          total_amount: order.total_amount,
          processed_by: { user_id: payment.processed_by_user_id },
        },
      });
      if (payment.method === 'cash')
        expect(payment.cash_tendered).toBe(payment.amount + payment.change_amount);
      else {
        expect(payment).toMatchObject({ cash_tendered: null, change_amount: 0 });
        expect(payment.reference_number).toBeTruthy();
      }
      if (payment.restaurant_id.equals(a1._id))
        days.add(
          new Date(payment.processed_at.getTime() + 7 * 3600_000).toISOString().slice(0, 10),
        );
      if (payment.restaurant_id.equals(b1._id))
        expect(order).toMatchObject({ tax_rate: 0.08, service_charge_rate: 0.05 });
    }
    expect(days.size).toBe(30);
    expect(days.has('2026-12-12')).toBe(true);
  });
});
