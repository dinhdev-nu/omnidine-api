import { randomUUID } from 'node:crypto';
import { Types } from 'mongoose';
import { record, string } from '../../helpers/auth-test-app';
import { rows } from '../../helpers/catalog-test-app';
import { version } from '../../helpers/order-test-app';
import { amount, bankInput, cashInput, paymentTestApp } from '../../helpers/payment-test-app';
import type { PaymentTestApp } from '../../helpers/payment-test-app';

describe('Payment input contracts, tenant history and processed-date queries', () => {
  let state: PaymentTestApp;
  beforeAll(async () => {
    state = await paymentTestApp();
  }, 30_000);
  beforeEach(async () => state.clearIpQuotas());
  afterAll(async () => {
    if (state) await state.close();
  });

  it('selects exactly one runtime checkout branch and rejects invalid or injected fields before persistence', async () => {
    const scenario = await state.scenario();
    const order = await state.ready(scenario);
    const cash = cashInput(order);
    const bank = bankInput(order);
    const noMethod = Object.fromEntries(Object.entries(cash).filter(([key]) => key !== 'method'));
    const noCash = Object.fromEntries(
      Object.entries(cash).filter(([key]) => key !== 'cash_tendered'),
    );
    const noReference = Object.fromEntries(
      Object.entries(bank).filter(([key]) => key !== 'reference_number'),
    );
    for (const payload of [
      noMethod,
      noCash,
      noReference,
      { ...cash, method: 'card' },
      { ...cash, method: null },
      { ...cash, cash_tendered: null },
      { ...cash, cash_tendered: 1.5 },
      { ...cash, cash_tendered: 0 },
      { ...cash, reference_number: 'Wrong branch' },
      { ...cash, confirmed_received: true },
      { ...bank, cash_tendered: 10_000 },
      { ...bank, reference_number: ' ' },
      { ...bank, reference_number: null },
      { ...bank, confirmed_received: false },
      { ...bank, confirmed_received: 'true' },
      { ...cash, idempotency_key: 'not-a-key' },
      { ...cash, expected_version: -1 },
      { ...cash, expected_version: Number.MAX_SAFE_INTEGER + 1 },
      { ...cash, expected_total: 0 },
      { ...cash, expected_total: Number.MAX_SAFE_INTEGER + 1 },
      { ...cash, amount: order.total_amount },
      { ...cash, processed_by_user_id: scenario.owner.id.toHexString() },
      { ...cash, return_url: 'https://example.test' },
      { ...cash, receipt_snapshot: {} },
    ])
      expect((await state.checkout(scenario, order, payload)).status).toBe(400);
    expect(
      await state.db
        .collection('payments')
        .countDocuments({ restaurant_id: new Types.ObjectId(scenario.restaurantId) }),
    ).toBe(0);
    expect(await state.getOrder(scenario, string(order.id))).toEqual(order);
  });

  it('accepts Unicode field boundaries, normalizes UUID casing and preserves nullable notes on replay', async () => {
    const scenario = await state.scenario();
    const order = await state.ready(scenario, 'takeaway');
    const key = randomUUID();
    const reference = '😀'.repeat(120);
    const input = bankInput(order, {
      idempotency_key: key.toUpperCase(),
      reference_number: reference,
      notes: '😀'.repeat(2000),
    });
    const created = await state.checkout(scenario, order, input);
    expect(created.status).toBe(201);
    expect(record(created.data.payment)).toMatchObject({
      idempotency_key: key,
      reference_number: reference,
      notes: input.notes,
    });
    expect((await state.checkout(scenario, order, { ...input, idempotency_key: key })).status).toBe(
      200,
    );
    const another = await state.ready(scenario, 'takeaway');
    for (const input of [
      bankInput(another, { reference_number: '😀'.repeat(121) }),
      cashInput(another, { notes: '😀'.repeat(2001) }),
    ])
      expect((await state.checkout(scenario, another, input)).status).toBe(400);
    const cash = cashInput(another);
    const paid = await state.checkout(scenario, another, cash);
    expect(paid.status).toBe(201);
    expect(record(paid.data.payment).notes).toBeNull();
    expect((await state.checkout(scenario, another, { ...cash, notes: null })).status).toBe(200);
  });

  it('requires a confirmed served unpaid Order, current version/total and sufficient cash without partial writes', async () => {
    const scenario = await state.scenario();
    const pendingAck = record((await state.qr(scenario)).data.acknowledgment);
    const pending = await state.getOrder(scenario, string(pendingAck.id));
    expect((await state.checkout(scenario, pending)).status).toBe(409);
    const unserved = record((await state.pos(scenario)).data.order);
    expect((await state.checkout(scenario, unserved)).status).toBe(409);
    const served = await state.serve(scenario, unserved);
    for (const payload of [
      cashInput(served, { expected_version: version(served) - 1 }),
      cashInput(served, { expected_total: amount(served.total_amount) + 1 }),
    ])
      expect((await state.checkout(scenario, served, payload)).status).toBe(409);
    expect(
      (
        await state.checkout(
          scenario,
          served,
          cashInput(served, { cash_tendered: amount(served.total_amount) - 1 }),
        )
      ).status,
    ).toBe(400);
    const cancelled = record((await state.pos(scenario)).data.order);
    const cancel = await state.request(
      `/restaurants/${scenario.restaurantId}/orders/${string(cancelled.id)}/cancel`,
      { expected_version: version(cancelled), cancel_reason: 'Guest cancelled' },
      { method: 'PATCH', token: scenario.owner.token },
    );
    expect(cancel.status).toBe(200);
    expect((await state.checkout(scenario, cancel.data)).status).toBe(409);
    expect(
      await state.db
        .collection('payments')
        .countDocuments({ restaurant_id: new Types.ObjectId(scenario.restaurantId) }),
    ).toBe(0);
    expect(await state.getOrder(scenario, string(served.id))).toEqual(served);
    expect((await state.checkout(scenario, served)).status).toBe(201);
    expect((await state.checkout(scenario, served)).status).toBe(409);
    expect(
      await state.db
        .collection('payments')
        .countDocuments({ restaurant_id: new Types.ObjectId(scenario.restaurantId) }),
    ).toBe(1);
  });

  it('rejects inconsistent stored totals instead of settling a different amount or receipt', async () => {
    const scenario = await state.scenario();
    const order = await state.ready(scenario);
    const orderId = new Types.ObjectId(string(order.id));
    await state.db.collection('orders').updateOne({ _id: orderId }, { $inc: { tax_amount: 1 } });
    const result = await state.checkout(scenario, order);
    expect(result.status).toBe(409);
    expect(result.body.details).toMatchObject({ reason: 'ORDER_TOTAL_MISMATCH' });
    expect(await state.db.collection('payments').countDocuments({ order_id: orderId })).toBe(0);
    expect((await state.getOrder(scenario, string(order.id))).payment_status).toBe('unpaid');
  });

  it('enforces tenant and accepted membership for checkout and all history reads without an Admin bypass', async () => {
    const scenario = await state.scenario();
    const other = await state.scenario();
    const staff = await state.fixture();
    const invited = await state.fixture();
    const admin = await state.fixture({ systemRole: 'admin' });
    await state.staff(scenario.owner, scenario.restaurantId, staff);
    expect(
      (
        await state.request(
          `/restaurants/${scenario.restaurantId}/staff`,
          { email: invited.email },
          { token: scenario.owner.token },
        )
      ).status,
    ).toBe(201);
    const order = await state.ready(scenario);
    const input = cashInput(order);
    const paid = await state.checkout(scenario, order, input, staff);
    expect(paid.status).toBe(201);
    const payment = record(paid.data.payment);
    const listPath = `/restaurants/${scenario.restaurantId}/payments`;
    const detailPath = `${listPath}/${string(payment.id)}`;
    for (const actor of [other.owner, invited, admin]) {
      expect((await state.request(listPath, undefined, { token: actor.token })).status).toBe(404);
      expect((await state.request(detailPath, undefined, { token: actor.token })).status).toBe(404);
      expect((await state.checkout(scenario, order, input, actor)).status).toBe(404);
    }
    expect((await state.request(detailPath, undefined, { token: staff.token })).status).toBe(200);
    expect(
      (
        await state.request(
          `/restaurants/${other.restaurantId}/payments/${string(payment.id)}`,
          undefined,
          { token: other.owner.token },
        )
      ).status,
    ).toBe(404);
    expect(
      (
        await state.request(
          `/restaurants/${other.restaurantId}/payments?order_id=${string(order.id)}`,
          undefined,
          { token: other.owner.token },
        )
      ).status,
    ).toBe(404);
    await state.db
      .collection('staff')
      .updateOne(
        { restaurant_id: new Types.ObjectId(scenario.restaurantId), user_id: staff.id },
        { $set: { status: 'inactive' } },
      );
    expect((await state.request(detailPath, undefined, { token: staff.token })).status).toBe(404);
    expect((await state.checkout(scenario, order, input, staff)).status).toBe(404);
    expect((await state.request(`/public/payments/${string(payment.id)}`)).status).toBe(404);
  });

  it('retains archived Owner history and replay while denying former Staff access', async () => {
    const scenario = await state.scenario();
    const staff = await state.fixture();
    await state.staff(scenario.owner, scenario.restaurantId, staff);
    const order = await state.ready(scenario);
    const input = cashInput(order);
    const paid = await state.checkout(scenario, order, input);
    expect(paid.status).toBe(201);
    expect(
      (
        await state.request(`/restaurants/${scenario.restaurantId}`, undefined, {
          method: 'DELETE',
          token: scenario.owner.token,
        })
      ).status,
    ).toBe(200);
    const path = `/restaurants/${scenario.restaurantId}/payments/${string(record(paid.data.payment).id)}`;
    expect((await state.request(path, undefined, { token: scenario.owner.token })).data).toEqual(
      paid.data.payment,
    );
    expect((await state.checkout(scenario, order, input)).status).toBe(200);
    expect((await state.request(path, undefined, { token: staff.token })).status).toBe(404);
    expect((await state.checkout(scenario, order, input, staff)).status).toBe(404);
  });

  it('filters completed history by processed HCM date, method and order with stable pagination and strict queries', async () => {
    const scenario = await state.scenario();
    const firstOrder = await state.ready(scenario, 'takeaway');
    const secondOrder = await state.ready(scenario, 'takeaway');
    const thirdOrder = await state.ready(scenario, 'takeaway');
    const first = record((await state.checkout(scenario, firstOrder)).data.payment);
    const second = record(
      (await state.checkout(scenario, secondOrder, bankInput(secondOrder))).data.payment,
    );
    const third = record((await state.checkout(scenario, thirdOrder)).data.payment);
    for (const [payment, date] of [
      [first, '2026-12-10T16:59:59.999Z'],
      [second, '2026-12-10T17:00:00.000Z'],
      [third, '2026-12-10T17:00:00.000Z'],
    ] as const)
      await state.db
        .collection('payments')
        .updateOne(
          { _id: new Types.ObjectId(string(payment.id)) },
          { $set: { processed_at: new Date(date), created_at: new Date('2026-12-01T00:00:00Z') } },
        );
    const stored = await state.db
      .collection('payments')
      .findOne({ _id: new Types.ObjectId(string(second.id)) });
    if (!stored) throw new Error('Expected committed Payment.');
    const legacy = ['pending', 'failed'].map((status) => ({
      ...stored,
      _id: new Types.ObjectId(),
      payment_number: `LEGACY-${randomUUID()}`,
      idempotency_key: randomUUID(),
      status,
    }));
    await state.db.collection('payments').insertMany(legacy);
    const path = `/restaurants/${scenario.restaurantId}/payments`;
    for (const payment of legacy)
      expect(
        (
          await state.request(`${path}/${payment._id.toHexString()}`, undefined, {
            token: scenario.owner.token,
          })
        ).status,
      ).toBe(404);
    const filtered = await state.request(
      `${path}?date=2026-12-11&method=banking_transfer&order_id=${string(secondOrder.id)}&limit=1`,
      undefined,
      { token: scenario.owner.token },
    );
    expect(filtered.status).toBe(200);
    expect(rows(filtered.data).map((payment) => payment.id)).toEqual([second.id]);
    expect(filtered.data.pagination).toMatchObject({ total: 1, total_pages: 1 });
    const page1 = await state.request(`${path}?date=2026-12-11&limit=1`, undefined, {
      token: scenario.owner.token,
    });
    const page2 = await state.request(`${path}?date=2026-12-11&limit=1&page=2`, undefined, {
      token: scenario.owner.token,
    });
    const expected = [string(second.id), string(third.id)].sort().reverse();
    expect([...rows(page1.data), ...rows(page2.data)].map((payment) => payment.id)).toEqual(
      expected,
    );
    expect(page1.data.pagination).toMatchObject({ total: 2, total_pages: 2 });
    for (const query of [
      'date=2026-02-30',
      'date=2026-2-01',
      'method=card',
      'order_id=bad',
      'page=0',
      'limit=101',
      'status=pending',
      'unknown=1',
    ])
      expect(
        (await state.request(`${path}?${query}`, undefined, { token: scenario.owner.token }))
          .status,
      ).toBe(400);
    expect(
      (
        await state.request(`${path}/${string(first.id)}?unknown=1`, undefined, {
          token: scenario.owner.token,
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await state.request(
          `/restaurants/${scenario.restaurantId}/orders/${string(firstOrder.id)}/payments?unknown=1`,
          cashInput(firstOrder),
          { token: scenario.owner.token },
        )
      ).status,
    ).toBe(400);
    expect(
      (await state.request(`${path}/not-an-id`, undefined, { token: scenario.owner.token })).status,
    ).toBe(400);
  });
});
