import { Types } from 'mongoose';
import { randomUUID } from 'node:crypto';
import { record, string } from '../helpers/auth-test-app';
import { rows } from '../helpers/catalog-test-app';
import { orderItems, version } from '../helpers/order-test-app';
import { bankInput, cashInput, paymentTestApp } from '../helpers/payment-test-app';
import type { PaymentTestApp } from '../helpers/payment-test-app';
import type { TenantActor } from '../helpers/tenant-test-app';

describe('First sales through the full application and delivered verification email', () => {
  let state: PaymentTestApp;

  beforeAll(async () => {
    state = await paymentTestApp();
  }, 30_000);
  beforeEach(async () => state.clearIpQuotas());
  afterAll(async () => {
    if (state) await state.close();
  }, 15_000);

  async function openRestaurant() {
    const owner = await state.signup('Owner A');
    const restaurant = await state.restaurant(owner, { name: 'A1' });
    const restaurantId = string(restaurant.id);
    const path = `/restaurants/${restaurantId}`;
    expect(restaurant).toMatchObject({
      owner_id: owner.id.toHexString(),
      accepts_orders: false,
      is_published: false,
      tax_rate: 0,
      service_charge_rate: 0,
    });
    const category = await state.category(owner, restaurantId);
    const menuItem = await state.item(owner, restaurantId, string(category.id), {
      name: 'X',
      base_price: 50_000,
    });
    const opened = await state.request(
      `${path}/online-orders`,
      { accepts_orders: true },
      { method: 'PATCH', token: owner.token },
    );
    expect(opened.status).toBe(200);
    expect(opened.data).toMatchObject({ accepts_orders: true, is_published: false });
    return { owner, restaurant, restaurantId, category, menuItem, path };
  }

  async function workspaces(actor: TenantActor) {
    const result = await state.request('/users/me/restaurants', undefined, { token: actor.token });
    expect(result.status).toBe(200);
    return rows(result.data).map((row) => ({ id: record(row.restaurant).id, role: row.role }));
  }

  async function checkSettlement(
    shop: Awaited<ReturnType<typeof openRestaurant>>,
    payment: Record<string, unknown>,
    expected: { cash: number; bank: number; discount: number },
  ): Promise<void> {
    const { owner, path, restaurantId } = shop;
    const paidAt = new Date(string(payment.processed_at));
    const date = paidAt.toLocaleDateString('sv-SE', { timeZone: 'Asia/Ho_Chi_Minh' });
    const total = expected.cash + expected.bank;
    const detail = await state.request(`${path}/payments/${string(payment.id)}`, undefined, {
      token: owner.token,
    });
    expect(detail.status).toBe(200);
    expect(detail.data).toEqual(payment);
    const orderId = new Types.ObjectId(string(payment.order_id));
    const paymentId = new Types.ObjectId(string(payment.id));
    expect(await state.db.collection('orders').findOne({ _id: orderId })).toMatchObject({
      status: 'completed',
      payment_status: 'paid',
      payment_id: paymentId,
      total_amount: total,
    });
    const payments = await state.db.collection('payments').find({ order_id: orderId }).toArray();
    const receipt = record(payment.receipt);
    expect(payments).toMatchObject([
      {
        _id: paymentId,
        amount: total,
        status: 'completed',
        receipt_snapshot: {
          ...receipt,
          payment_id: paymentId,
          order_id: orderId,
          restaurant: { ...record(receipt.restaurant), id: new Types.ObjectId(restaurantId) },
          items: orderItems(receipt).map((item) => ({
            ...item,
            order_item_id: new Types.ObjectId(string(item.order_item_id)),
          })),
          processed_by: {
            ...record(receipt.processed_by),
            user_id: new Types.ObjectId(string(payment.processed_by_user_id)),
          },
          processed_at: paidAt,
        },
      },
    ]);
    const report = await state.request(`${path}/reports?from=${date}&to=${date}`, undefined, {
      token: owner.token,
    });
    expect(report.status).toBe(200);
    expect(report.data).toEqual({
      restaurant_id: restaurantId,
      from: date,
      to: date,
      currency: 'VND',
      timezone: 'Asia/Ho_Chi_Minh',
      days: [
        {
          date,
          total_collected: total,
          cash_collected: expected.cash,
          bank_collected: expected.bank,
          paid_order_count: 1,
          discount_total: expected.discount,
          cancelled_order_count: 0,
        },
      ],
    });
  }

  it('onboards two Owners, isolates their workspaces and reconciles an unpublished takeaway with a cash receipt', async () => {
    const shop = await openRestaurant();
    const { owner, restaurant, restaurantId, path, menuItem } = shop;
    const second = await state.restaurant(owner, { name: 'A2' });
    const other = await state.signup('Owner B');
    const foreign = await state.restaurant(other, { name: 'B1' });
    const mine = await workspaces(owner);
    expect(mine).toHaveLength(2);
    expect(mine).toEqual(
      expect.arrayContaining([
        { id: restaurantId, role: 'owner' },
        { id: second.id, role: 'owner' },
      ]),
    );
    expect(await workspaces(other)).toEqual([{ id: foreign.id, role: 'owner' }]);

    const slug = string(restaurant.slug);
    expect((await state.request(`/public/restaurants/${slug}/menu`)).status).toBe(404);
    const init = await state.request(`/restaurants/${slug}/pos/init`, undefined, owner);
    expect(init.status).toBe(200);
    expect(init.data).toMatchObject({
      role: 'owner',
      receiving: { can_order: true, reason: null },
      items: [{ id: menuItem.id, base_price: 50_000 }],
      tables: [],
    });
    const input = {
      request_id: randomUUID(),
      order_type: 'takeaway',
      items: [{ menu_item_id: menuItem.id, quantity: 2 }],
    };
    const created = await state.request(`${path}/orders`, input, owner);
    expect(created.status).toBe(201);
    const order = record(created.data.order);
    expect(order).toMatchObject({
      restaurant_id: restaurantId,
      table_id: null,
      status: 'confirmed',
      total_amount: 100_000,
    });
    const served = await state.serve(shop, order);
    const checkout = await state.checkout(
      shop,
      served,
      cashInput(served, { cash_tendered: 200_000 }),
    );
    expect(checkout.status).toBe(201);
    expect(checkout.data).toMatchObject({
      order: { id: order.id, payment_status: 'paid', version: version(served) + 1 },
      table: null,
      payment: {
        order_id: order.id,
        method: 'cash',
        amount: 100_000,
        change_amount: 100_000,
        receipt: {
          table: null,
          items: [{ item_name: 'X', quantity: 2, total_price: 100_000 }],
          processed_by: { user_id: owner.id.toHexString(), full_name: owner.fullName },
        },
      },
    });
    const replay = await state.request(`${path}/orders`, input, owner);
    expect(replay.status).toBe(200);
    expect(replay.data).toEqual({ order: checkout.data.order, idempotent: true });
    const payment = record(checkout.data.payment);
    expect(
      (await state.request(`${path}/payments/${string(payment.id)}`, undefined, other)).status,
    ).toBe(404);
    await checkSettlement(shop, payment, { cash: 100_000, bank: 0, discount: 0 });
  }, 40_000);

  it('accepts Staff, serves a QR request with an extra item, reconciles bank settlement and protects the next table occupant', async () => {
    const base = await openRestaurant();
    const { owner, restaurant, restaurantId, category, menuItem, path } = base;
    const staff = await state.signup('Staff S');
    const other = await state.signup('Owner B');
    const foreign = await state.restaurant(other, { name: 'B1' });
    const extra = await state.item(owner, restaurantId, string(category.id), {
      name: 'Y',
      base_price: 30_000,
    });
    const table = await state.table(owner, restaurantId, { table_number: 'T1' });
    const shop = { ...base, table };
    const patch = { method: 'PATCH', token: owner.token };
    const staffPatch = { method: 'PATCH', token: staff.token };
    const invite = await state.request(`${path}/staff`, { email: staff.email }, owner);
    expect(invite.status).toBe(201);
    expect(await workspaces(staff)).toEqual([]);
    const membershipId = string(invite.data.id);
    const accepted = await state.request(
      `/users/me/invitations/${membershipId}/respond`,
      { action: 'accept', expected_version: invite.data.version },
      staff,
    );
    expect(accepted.status).toBe(200);
    expect(await workspaces(staff)).toEqual([{ id: restaurantId, role: 'staff' }]);
    expect(
      (await state.request(`/restaurants/${string(foreign.id)}/orders`, undefined, staff)).status,
    ).toBe(404);
    const itemPath = `${path}/menu/items/${string(extra.id)}`;
    expect((await state.request(itemPath, { base_price: 1 }, staffPatch)).status).toBe(403);
    for (const is_available of [false, true]) {
      const updated = await state.request(`${itemPath}/availability`, { is_available }, staffPatch);
      expect(updated.status).toBe(200);
      expect(updated.data.is_available).toBe(is_available);
    }

    expect(
      (await state.request(path, { tax_rate: 0.08, service_charge_rate: 0.05 }, patch)).status,
    ).toBe(200);
    expect((await state.request(`${path}/publish`, { is_published: true }, patch)).status).toBe(
      200,
    );
    const scan = await state.request(`/public/tables/${string(table.qr_code)}`);
    expect(scan.status).toBe(200);
    expect(scan.data).toMatchObject({
      restaurant: { slug: restaurant.slug },
      table: { id: table.id },
      ordering: { can_order: true, reason: null },
    });
    const requestId = randomUUID();
    const qr = await state.qr(shop, { request_id: requestId });
    expect(qr.status).toBe(201);
    const ack = record(qr.data.acknowledgment);
    expect(ack).toMatchObject({ status: 'pending', total_amount: 56_500 });
    const orderPath = `${path}/orders/${string(ack.id)}`;
    expect((await state.request(orderPath)).status).toBe(401);
    expect((await state.qr(shop)).status).toBe(409);
    const tablePath = `${path}/tables/${string(table.id)}`;
    const current = await state.request(`${tablePath}/active-order`, undefined, staff);
    expect(current.status).toBe(200);
    const pending = record(current.data.order);
    expect(pending).toMatchObject({ id: ack.id, status: 'pending', source: 'qr' });
    const confirmed = await state.request(
      `${orderPath}/status`,
      { expected_version: version(pending), status: 'confirmed' },
      staffPatch,
    );
    expect(confirmed.status).toBe(200);
    const added = await state.request(
      `${orderPath}/items`,
      {
        expected_version: version(confirmed.data),
        items: [{ menu_item_id: extra.id, quantity: 1 }],
      },
      staff,
    );
    expect(added.status).toBe(200);
    expect(orderItems(added.data).map((line) => line.menu_item_id)).toEqual([
      menuItem.id,
      extra.id,
    ]);
    const discounted = await state.request(
      `${orderPath}/discount`,
      { expected_version: version(added.data), type: 'fixed', value: 5_000, reason: 'Opening day' },
      patch,
    );
    expect(discounted.status).toBe(200);
    const served = await state.serve(shop, discounted.data, staff);
    expect(served.total_amount).toBe(84_750);
    const bank = bankInput(served);
    const checkout = await state.checkout(shop, served, bank, staff);
    expect(checkout.status).toBe(201);
    expect(checkout.data).toMatchObject({
      table: { id: table.id, status: 'available', active_order_id: null },
      payment: {
        order_id: ack.id,
        method: 'banking_transfer',
        reference_number: bank.reference_number,
        receipt: {
          table: { table_number: 'T1' },
          processed_by: { user_id: staff.id.toHexString(), full_name: staff.fullName },
          subtotal: 80_000,
          discount_amount: 5_000,
          tax_amount: 6_000,
          service_charge_amount: 3_750,
          total_amount: 84_750,
        },
      },
    });
    const next = await state.pos(shop, { order_type: 'dine_in', table_id: table.id }, staff);
    expect(next.status).toBe(201);
    const occupant = record(next.data.order);
    const replay = await state.qr(shop, { request_id: requestId });
    expect(replay.status).toBe(200);
    expect(replay.data).toEqual({ acknowledgment: ack, idempotent: true });
    const bankReplay = await state.checkout(shop, served, bank, staff);
    expect(bankReplay.status).toBe(200);
    expect(bankReplay.data).toEqual({ ...checkout.data, idempotent: true, table: null });
    await checkSettlement(shop, record(checkout.data.payment), {
      cash: 0,
      bank: 84_750,
      discount: 5_000,
    });
    const tableKey = { _id: new Types.ObjectId(string(table.id)) };
    expect(await state.db.collection('tables').findOne(tableKey)).toMatchObject({
      status: 'occupied',
      active_order_id: new Types.ObjectId(string(occupant.id)),
    });
    const cancelled = await state.request(
      `${path}/orders/${string(occupant.id)}/cancel`,
      { expected_version: version(occupant), cancel_reason: 'Guest left' },
      patch,
    );
    expect(cancelled.status).toBe(200);
    expect(cancelled.data).toMatchObject({
      status: 'cancelled',
      items: occupant.items,
      total_amount: occupant.total_amount,
    });
    expect(await state.db.collection('tables').findOne(tableKey)).toMatchObject({
      status: 'available',
      active_order_id: null,
    });

    const removed = await state.request(
      `${path}/staff/${membershipId}/status`,
      { status: 'inactive', expected_version: accepted.data.version },
      patch,
    );
    expect(removed.status).toBe(200);
    expect((await state.request(orderPath, undefined, staff)).status).toBe(404);
  }, 50_000);
});
