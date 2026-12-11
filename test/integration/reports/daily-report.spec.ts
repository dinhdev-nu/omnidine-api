import { Types } from 'mongoose';
import type { ClientSession } from 'mongoose';
import { randomUUID } from 'node:crypto';
import { OrderRepository } from 'src/modules/orders/persistence/order.repository';
import { PaymentRepository } from 'src/modules/payments/persistence/payment.repository';
import { record, string } from '../../helpers/auth-test-app';
import type { OrderScenario } from '../../helpers/order-test-app';
import { version } from '../../helpers/order-test-app';
import { bankInput, cashInput, paymentTestApp } from '../../helpers/payment-test-app';
import type { PaymentTestApp } from '../../helpers/payment-test-app';
import { gate } from '../../helpers/tenant-test-app';

const reportDate = '2026-12-11';
const emptyMetrics = {
  total_collected: 0,
  cash_collected: 0,
  bank_collected: 0,
  paid_order_count: 0,
  discount_total: 0,
  cancelled_order_count: 0,
};

describe('Owner daily collected report over a consistent Mongo snapshot', () => {
  let state: PaymentTestApp;
  beforeAll(async () => {
    state = await paymentTestApp();
  }, 30_000);
  beforeEach(async () => state.clearIpQuotas());
  afterEach(() => jest.restoreAllMocks());
  afterAll(async () => {
    if (state) await state.close();
  });

  async function report(scenario: OrderScenario, date = reportDate, actor = scenario.owner) {
    return state.request(
      `/restaurants/${scenario.restaurantId}/reports/daily?date=${date}`,
      undefined,
      {
        token: actor.token,
      },
    );
  }

  async function setProcessed(payment: Record<string, unknown>, date: string): Promise<void> {
    await state.db
      .collection('payments')
      .updateOne(
        { _id: new Types.ObjectId(string(payment.id)) },
        { $set: { processed_at: new Date(date) } },
      );
  }

  it('reconciles cash, bank, paid discounts and cancellations by their own dates without counting unpaid Orders or replays', async () => {
    const scenario = await state.scenario();
    let cashOrder = await state.ready(scenario, 'takeaway');
    const discounted = await state.request(
      `/restaurants/${scenario.restaurantId}/orders/${string(cashOrder.id)}/discount`,
      {
        expected_version: version(cashOrder),
        type: 'fixed',
        value: 2_000,
        reason: 'Loyal customer',
      },
      { method: 'PATCH', token: scenario.owner.token },
    );
    expect(discounted.status).toBe(200);
    cashOrder = discounted.data;
    const cash = cashInput(cashOrder);
    const cashPayment = record((await state.checkout(scenario, cashOrder, cash)).data.payment);
    const bankOrder = await state.ready(scenario, 'takeaway');
    const bank = bankInput(bankOrder);
    const bankPayment = record((await state.checkout(scenario, bankOrder, bank)).data.payment);
    await setProcessed(cashPayment, '2026-12-10T17:00:00.000Z');
    await setProcessed(bankPayment, '2026-12-11T16:59:59.999Z');
    const stored = await state.db
      .collection('payments')
      .findOne({ _id: new Types.ObjectId(string(bankPayment.id)) });
    if (!stored) throw new Error('Expected committed Payment.');
    await state.db.collection('payments').insertMany(
      ['pending', 'failed'].map((status) => ({
        ...stored,
        _id: new Types.ObjectId(),
        payment_number: `LEGACY-${new Types.ObjectId().toHexString()}`,
        idempotency_key: randomUUID(),
        processed_at: new Date('2026-12-11T03:00:00.000Z'),
        amount: 777_777,
        status,
      })),
    );

    for (const date of ['2026-12-10T16:59:59.999Z', '2026-12-11T17:00:00.000Z']) {
      const order = await state.ready(scenario, 'takeaway');
      const payment = record((await state.checkout(scenario, order)).data.payment);
      await setProcessed(payment, date);
    }
    await state.ready(scenario, 'takeaway');
    const toCancel = record((await state.pos(scenario)).data.order);
    const cancelled = await state.request(
      `/restaurants/${scenario.restaurantId}/orders/${string(toCancel.id)}/cancel`,
      { expected_version: version(toCancel), cancel_reason: 'Guest cancelled' },
      { method: 'PATCH', token: scenario.owner.token },
    );
    expect(cancelled.status).toBe(200);
    await state.db
      .collection('orders')
      .updateMany(
        { restaurant_id: new Types.ObjectId(scenario.restaurantId) },
        { $set: { created_at: new Date('2026-12-01T00:00:00.000Z') } },
      );
    await state.db
      .collection('orders')
      .updateOne(
        { _id: new Types.ObjectId(string(toCancel.id)) },
        { $set: { cancelled_at: new Date('2026-12-11T03:00:00.000Z') } },
      );
    const first = await report(scenario);
    expect(first.status).toBe(200);
    expect(first.data).toEqual({
      restaurant_id: scenario.restaurantId,
      date: reportDate,
      timezone: 'Asia/Ho_Chi_Minh',
      currency: 'VND',
      total_collected: 18_000,
      cash_collected: 8_000,
      bank_collected: 10_000,
      paid_order_count: 2,
      discount_total: 2_000,
      cancelled_order_count: 1,
    });
    expect((await state.checkout(scenario, cashOrder, cash)).status).toBe(200);
    expect((await state.checkout(scenario, bankOrder, bank)).status).toBe(200);
    expect((await report(scenario)).data).toEqual(first.data);
  }, 30_000);

  it('returns all six zero metrics for an empty day', async () => {
    const scenario = await state.scenario();
    const result = await report(scenario, '2000-01-01');
    expect(result.status).toBe(200);
    expect(result.data).toEqual({
      restaurant_id: scenario.restaurantId,
      date: '2000-01-01',
      timezone: 'Asia/Ho_Chi_Minh',
      currency: 'VND',
      ...emptyMetrics,
    });
  });

  it('scopes each restaurant to its Owner and denies Staff, unrelated Owner and system Admin access', async () => {
    const scenario = await state.scenario();
    const ownSecond = await state.restaurant(scenario.owner);
    const other = await state.scenario();
    const staff = await state.fixture();
    const admin = await state.fixture({ systemRole: 'admin' });
    await state.staff(scenario.owner, scenario.restaurantId, staff);
    expect((await report(scenario)).status).toBe(200);
    expect(
      (
        await state.request(
          `/restaurants/${string(ownSecond.id)}/reports/daily?date=${reportDate}`,
          undefined,
          { token: scenario.owner.token },
        )
      ).data,
    ).toMatchObject({ restaurant_id: ownSecond.id, ...emptyMetrics });
    expect((await report(scenario, reportDate, staff)).status).toBe(403);
    expect((await report(scenario, reportDate, other.owner)).status).toBe(404);
    expect((await report(scenario, reportDate, admin)).status).toBe(404);
    expect((await report(other, reportDate, scenario.owner)).status).toBe(404);
    expect(
      (
        await state.request(
          `/restaurants/${scenario.restaurantId}/reports/daily?date=${reportDate}`,
        )
      ).status,
    ).toBe(401);
  });

  it('keeps archived report history readable only by the Owner', async () => {
    const scenario = await state.scenario();
    const staff = await state.fixture();
    await state.staff(scenario.owner, scenario.restaurantId, staff);
    const order = await state.ready(scenario, 'takeaway');
    const paid = await state.checkout(scenario, order);
    expect(paid.status).toBe(201);
    await setProcessed(record(paid.data.payment), '2026-12-11T03:00:00.000Z');
    expect(
      (
        await state.request(`/restaurants/${scenario.restaurantId}`, undefined, {
          method: 'DELETE',
          token: scenario.owner.token,
        })
      ).status,
    ).toBe(200);
    const result = await report(scenario);
    expect(result.status).toBe(200);
    expect(result.data).toMatchObject({ total_collected: 10_000, paid_order_count: 1 });
    expect((await report(scenario, reportDate, staff)).status).toBe(404);
  });

  it('requires one valid calendar date and rejects all unsupported query fields', async () => {
    const scenario = await state.scenario();
    const path = `/restaurants/${scenario.restaurantId}/reports/daily`;
    for (const query of [
      '',
      '?date=',
      '?date=2026-02-30',
      '?date=1900-02-29',
      '?date=2026-2-01',
      '?date=2026-12-11T00:00:00Z',
      '?date=2026-12-11&date=2026-12-12',
      '?date=2026-12-11&page=1',
      '?date=2026-12-11&restaurant_id=another',
    ])
      expect(
        (await state.request(path + query, undefined, { token: scenario.owner.token })).status,
      ).toBe(400);
    expect((await report(scenario, '2024-02-29')).status).toBe(200);
  });

  it('does not round a collected total outside the API safe integer range', async () => {
    const scenario = await state.scenario();
    expect(
      (
        await state.request(
          `/restaurants/${scenario.restaurantId}/menu/items/${string(scenario.menuItem.id)}`,
          { base_price: Number.MAX_SAFE_INTEGER },
          { method: 'PATCH', token: scenario.owner.token },
        )
      ).status,
    ).toBe(200);
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const order = await state.ready(scenario, 'takeaway');
      expect(order.total_amount).toBe(Number.MAX_SAFE_INTEGER);
      const paid = await state.checkout(scenario, order, bankInput(order));
      expect(paid.status).toBe(201);
      await setProcessed(record(paid.data.payment), '2026-12-11T03:00:00.000Z');
      if (attempt === 0) {
        const valid = await report(scenario);
        expect(valid.status).toBe(200);
        expect(valid.data).toMatchObject({
          total_collected: Number.MAX_SAFE_INTEGER,
          bank_collected: Number.MAX_SAFE_INTEGER,
          paid_order_count: 1,
        });
      }
    }
    const result = await report(scenario);
    expect(result.status).toBe(503);
    expect(result.body.details).toMatchObject({ reason: 'DEPENDENCY_UNAVAILABLE' });
    expect(result.body).not.toHaveProperty('data');
  });

  it('uses the same snapshot session for collected totals and cancellations while checkout/cancel commit concurrently', async () => {
    const scenario = await state.scenario();
    const served = await state.ready(scenario, 'takeaway');
    const pending = record((await state.pos(scenario)).data.order);
    const payments = state.app.get(PaymentRepository);
    const aggregate = payments.aggregateCompletedInPeriod.bind(payments);
    const cancelledQuery = jest.spyOn(state.app.get(OrderRepository), 'countCancelledInPeriod');
    const barrier = gate();
    let snapshotSession: ClientSession | undefined;
    jest.spyOn(payments, 'aggregateCompletedInPeriod').mockImplementationOnce(async (...args) => {
      snapshotSession = args[3];
      const result = await aggregate(...args);
      barrier.arrive();
      await barrier.wait;
      return result;
    });
    const reading = report(scenario);
    try {
      await barrier.reached;
      expect(snapshotSession?.inTransaction()).toBe(true);
      const paid = await state.checkout(scenario, served);
      expect(paid.status).toBe(201);
      await setProcessed(record(paid.data.payment), '2026-12-11T03:00:00.000Z');
      expect(
        (
          await state.request(
            `/restaurants/${scenario.restaurantId}/orders/${string(pending.id)}/cancel`,
            { expected_version: version(pending), cancel_reason: 'Concurrent cancellation' },
            { method: 'PATCH', token: scenario.owner.token },
          )
        ).status,
      ).toBe(200);
      await state.db
        .collection('orders')
        .updateOne(
          { _id: new Types.ObjectId(string(pending.id)) },
          { $set: { cancelled_at: new Date('2026-12-11T03:00:00.000Z') } },
        );
      barrier.release();
      const snapshot = await reading;
      expect(snapshot.status).toBe(200);
      expect(snapshot.data).toMatchObject(emptyMetrics);
      expect(cancelledQuery.mock.calls[0]?.[3]).toBe(snapshotSession);
      const fresh = await report(scenario);
      expect(fresh.status).toBe(200);
      expect(fresh.data).toMatchObject({
        total_collected: 10_000,
        cash_collected: 10_000,
        bank_collected: 0,
        paid_order_count: 1,
        cancelled_order_count: 1,
      });
    } finally {
      barrier.release();
      await reading;
    }
  }, 20_000);
});
