import { mongo, Types } from 'mongoose';
import type { ClientSession } from 'mongoose';
import { randomUUID } from 'node:crypto';
import { AppLoggerService } from 'src/infrastructure/logging/logger.service';
import { MongoTransactionService } from 'src/infrastructure/mongo/mongo-transaction.service';
import { OrderRepository } from 'src/modules/orders/persistence/order.repository';
import { PaymentRepository } from 'src/modules/payments/persistence/payment.repository';
import { RestaurantRepository } from 'src/modules/restaurants/persistence/restaurant.repository';
import { TableRepository } from 'src/modules/tables/persistence/table.repository';
import { record, string } from '../../helpers/auth-test-app';
import { orderItems, version } from '../../helpers/order-test-app';
import { amount, bankInput, cashInput, paymentTestApp } from '../../helpers/payment-test-app';
import type { PaymentTestApp } from '../../helpers/payment-test-app';
import { gate } from '../../helpers/tenant-test-app';

describe('Checkout, receipt snapshots and single settlement through real HTTP/Mongo', () => {
  let state: PaymentTestApp;
  beforeAll(async () => {
    state = await paymentTestApp();
  }, 30_000);
  beforeEach(async () => state.clearIpQuotas());
  afterEach(() => jest.restoreAllMocks());
  afterAll(async () => {
    if (state) await state.close();
  });

  it('settles cash atomically with canonical amounts, one version increment and the released table', async () => {
    const scenario = await state.scenario({ tax_rate: 0.08, service_charge_rate: 0.05 });
    const order = await state.ready(scenario, 'dine_in', {
      items: [{ menu_item_id: scenario.menuItem.id, quantity: 2, notes: 'No ice' }],
    });
    const result = await state.checkout(
      scenario,
      order,
      cashInput(order, { cash_tendered: 30_000 }),
    );
    expect(result.status).toBe(201);
    expect(result.data.idempotent).toBe(false);
    const payment = record(result.data.payment);
    expect(payment).toMatchObject({
      restaurant_id: scenario.restaurantId,
      order_id: order.id,
      amount: 22_600,
      currency: 'VND',
      method: 'cash',
      status: 'completed',
      cash_tendered: 30_000,
      change_amount: 7_400,
      reference_number: null,
      processed_by_user_id: scenario.owner.id.toHexString(),
    });
    expect(payment.payment_number).toMatch(/^PAY-\d{8}-[A-Z0-9]+$/u);
    expect(result.data.order).toMatchObject({
      id: order.id,
      status: 'completed',
      payment_status: 'paid',
      version: version(order) + 1,
      payment_id: payment.id,
      completed_at: payment.processed_at,
    });
    expect(result.data.table).toMatchObject({
      id: scenario.table.id,
      status: 'available',
      active_order_id: null,
    });
    expect(record(payment.receipt)).toMatchObject({
      payment_id: payment.id,
      order_id: order.id,
      total_amount: 22_600,
      subtotal: 20_000,
      tax_amount: 1_600,
      service_charge_amount: 1_000,
      currency: 'VND',
      processed_by: {
        user_id: scenario.owner.id.toHexString(),
        full_name: scenario.owner.fullName,
      },
      table: { table_number: scenario.table.table_number, name: null },
    });
    expect(payment).not.toHaveProperty('request_fingerprint');
    expect(payment).not.toHaveProperty('receipt_snapshot');
    const saved = await state.db
      .collection('payments')
      .findOne({ _id: new Types.ObjectId(string(payment.id)) });
    if (!saved) throw new Error('Expected committed Payment.');
    // Read through the driver so Mongoose cannot hide a wrong BSON type on disk.
    const snapshot = record(saved.receipt_snapshot);
    expect(snapshot.currency).toBe('VND');
    expect([
      snapshot.payment_id,
      snapshot.order_id,
      record(snapshot.restaurant).id,
      orderItems(snapshot)[0].order_item_id,
      record(snapshot.processed_by).user_id,
    ]).toStrictEqual([
      new Types.ObjectId(string(payment.id)),
      new Types.ObjectId(string(order.id)),
      new Types.ObjectId(scenario.restaurantId),
      new Types.ObjectId(string(orderItems(order)[0].id)),
      scenario.owner.id,
    ]);
    expect(saved).not.toHaveProperty('currency');
    expect(await state.getOrder(scenario, string(order.id))).toEqual(result.data.order);
  });

  it('records bank manual settlement by accepted Staff and freezes the collector identity', async () => {
    const scenario = await state.scenario();
    const staff = await state.fixture();
    await state.staff(scenario.owner, scenario.restaurantId, staff);
    const order = await state.ready(scenario);
    const input = bankInput(order, { reference_number: 'VCB-123' });
    const result = await state.checkout(scenario, order, input, staff);
    expect(result.status).toBe(201);
    expect(result.data.payment).toMatchObject({
      method: 'banking_transfer',
      amount: order.total_amount,
      cash_tendered: null,
      change_amount: 0,
      reference_number: 'VCB-123',
      processed_by_user_id: staff.id.toHexString(),
      receipt: { processed_by: { user_id: staff.id.toHexString(), full_name: staff.fullName } },
    });
    const paymentId = new Types.ObjectId(string(record(result.data.payment).id));
    const orderId = new Types.ObjectId(string(order.id));
    const tableId = new Types.ObjectId(string(scenario.table.id));
    const beforePayment = await state.db.collection('payments').findOne({ _id: paymentId });
    const beforeOrder = await state.db.collection('orders').findOne({ _id: orderId });
    const beforeTable = await state.db.collection('tables').findOne({ _id: tableId });
    expect(beforePayment).not.toBeNull();
    expect(beforeOrder).not.toBeNull();
    expect(beforeTable).not.toBeNull();
    const changed = await state.checkout(
      scenario,
      order,
      { ...input, reference_number: 'VCB-456' },
      staff,
    );
    expect(changed.status).toBe(409);
    expect(changed.body.details).toMatchObject({ reason: 'IDEMPOTENCY_KEY_REUSED' });
    expect(await state.db.collection('payments').findOne({ _id: paymentId })).toEqual(
      beforePayment,
    );
    expect(await state.db.collection('payments').countDocuments({ order_id: orderId })).toBe(1);
    expect(await state.db.collection('orders').findOne({ _id: orderId })).toEqual(beforeOrder);
    expect(await state.db.collection('tables').findOne({ _id: tableId })).toEqual(beforeTable);
    const loaded = await state.request(
      `/restaurants/${scenario.restaurantId}/payments/${paymentId.toHexString()}`,
      undefined,
      { token: staff.token },
    );
    expect(loaded.status).toBe(200);
    expect(loaded.data).toEqual(result.data.payment);
    expect(await state.getOrder(scenario, string(order.id))).toEqual(result.data.order);
    const replay = await state.checkout(scenario, order, input, staff);
    expect(replay.status).toBe(200);
    expect(replay.data).toEqual({ ...result.data, table: null, idempotent: true });
  });

  it('settles takeaway without querying or releasing any Table', async () => {
    const scenario = await state.scenario();
    const order = await state.ready(scenario, 'takeaway');
    const tables = state.app.get(TableRepository);
    const release = jest.spyOn(tables, 'releaseForOrder');
    const find = jest.spyOn(tables, 'findInRestaurant');
    const result = await state.checkout(scenario, order);
    expect(result.status).toBe(201);
    expect(result.data.table).toBeNull();
    expect(record(record(result.data.payment).receipt).table).toBeNull();
    expect(release).not.toHaveBeenCalled();
    expect(find).not.toHaveBeenCalled();
  });

  it('settles simultaneous identical requests once and returns replay 200 before paid/version checks', async () => {
    const scenario = await state.scenario();
    const order = await state.ready(scenario);
    const input = cashInput(order);
    const results = await Promise.all([
      state.checkout(scenario, order, input),
      state.checkout(scenario, order, input),
    ]);
    expect(results.map((result) => result.status).sort()).toEqual([200, 201]);
    const created = results.find((result) => result.status === 201);
    const replay = results.find((result) => result.status === 200);
    if (!created || !replay) throw new Error('Expected create and replay outcomes.');
    expect(replay.data).toEqual({ ...created.data, table: null, idempotent: true });
    expect(
      await state.db
        .collection('payments')
        .countDocuments({ order_id: new Types.ObjectId(string(order.id)) }),
    ).toBe(1);
    expect(version(record(created.data.order))).toBe(version(order) + 1);
  });

  it('allows only one of different cash/bank intentions to settle the same Order', async () => {
    const scenario = await state.scenario();
    const order = await state.ready(scenario);
    const results = await Promise.all([
      state.checkout(scenario, order, cashInput(order)),
      state.checkout(scenario, order, bankInput(order)),
    ]);
    expect(results.map((result) => result.status).sort()).toEqual([201, 409]);
    expect(
      await state.db
        .collection('payments')
        .countDocuments({ order_id: new Types.ObjectId(string(order.id)) }),
    ).toBe(1);
    const current = await state.getOrder(scenario, string(order.id));
    expect(current).toMatchObject({
      status: 'completed',
      payment_status: 'paid',
      version: version(order) + 1,
    });
  });

  it.each(['method', 'cash_tendered', 'expected_version', 'expected_total', 'notes'])(
    'rejects an existing checkout key with changed %s without modifying settlement',
    async (field) => {
      const scenario = await state.scenario();
      const order = await state.ready(scenario);
      const input = cashInput(order);
      const created = await state.checkout(scenario, order, input);
      expect(created.status).toBe(201);
      const changed =
        field === 'method'
          ? bankInput(order, { idempotency_key: input.idempotency_key })
          : {
              ...input,
              [field]: field === 'notes' ? 'Different intent' : amount(input[field]) + 1,
            };
      const rejected = await state.checkout(scenario, order, changed);
      expect(rejected.status).toBe(409);
      expect(rejected.body.details).toMatchObject({ reason: 'IDEMPOTENCY_KEY_REUSED' });
      expect((await state.checkout(scenario, order, input)).data).toEqual({
        ...created.data,
        table: null,
        idempotent: true,
      });
    },
  );

  it('binds the idempotency key to its actor and target Order inside the restaurant', async () => {
    const scenario = await state.scenario();
    const staff = await state.fixture();
    await state.staff(scenario.owner, scenario.restaurantId, staff);
    const first = await state.ready(scenario, 'takeaway');
    const second = await state.ready(scenario, 'takeaway');
    const input = cashInput(first);
    expect((await state.checkout(scenario, first, input)).status).toBe(201);
    for (const result of [
      await state.checkout(scenario, first, input, staff),
      await state.checkout(scenario, second, input),
    ]) {
      expect(result.status).toBe(409);
      expect(result.body.details).toMatchObject({ reason: 'IDEMPOTENCY_KEY_REUSED' });
    }
    expect((await state.getOrder(scenario, string(second.id))).payment_status).toBe('unpaid');
  });

  it('replays the same key when Mongo retries a stale checkout transaction callback', async () => {
    const scenario = await state.scenario();
    const order = await state.ready(scenario);
    const input = cashInput(order);
    const restaurants = state.app.get(RestaurantRepository);
    const original = restaurants.touchActive.bind(restaurants);
    const barrier = gate();
    jest.spyOn(restaurants, 'touchActive').mockImplementationOnce(async (...args) => {
      barrier.arrive();
      await barrier.wait;
      return original(...args);
    });
    const stale = state.checkout(scenario, order, input);
    try {
      await barrier.reached;
      const winner = await state.checkout(scenario, order, input);
      expect(winner.status).toBe(201);
      barrier.release();
      expect((await stale).data).toEqual({ ...winner.data, table: null, idempotent: true });
    } finally {
      barrier.release();
      await stale;
    }
  });

  it('preserves receipt identity and values after menu/profile/User/table edits, QR rotation and table reuse', async () => {
    const scenario = await state.scenario({ tax_rate: 0.08, service_charge_rate: 0.05 });
    const order = await state.ready(scenario);
    const input = cashInput(order);
    const created = await state.checkout(scenario, order, input);
    expect(created.status).toBe(201);
    const payment = record(created.data.payment);
    const receipt = record(payment.receipt);
    for (const [path, body] of [
      [
        `/restaurants/${scenario.restaurantId}`,
        { name: 'Changed Restaurant', address: 'New address', tax_rate: 0.2 },
      ],
      [
        `/restaurants/${scenario.restaurantId}/menu/items/${string(scenario.menuItem.id)}`,
        { name: 'New dish', base_price: 20_000 },
      ],
      [
        `/restaurants/${scenario.restaurantId}/tables/${string(scenario.table.id)}`,
        { table_number: 'Changed', name: 'New table' },
      ],
      ['/users/me', { full_name: 'Changed collector' }],
    ] as const)
      expect(
        (await state.request(path, body, { method: 'PATCH', token: scenario.owner.token })).status,
      ).toBe(200);
    expect(
      (
        await state.request(
          `/restaurants/${scenario.restaurantId}/tables/${string(scenario.table.id)}/qr`,
          { expected_qr_code: scenario.table.qr_code },
          { token: scenario.owner.token },
        )
      ).status,
    ).toBe(200);
    const next = record(
      (await state.pos(scenario, { order_type: 'dine_in', table_id: scenario.table.id })).data
        .order,
    );
    const get = await state.request(
      `/restaurants/${scenario.restaurantId}/payments/${string(payment.id)}`,
      undefined,
      { token: scenario.owner.token },
    );
    expect(get.status).toBe(200);
    expect(record(get.data.receipt)).toEqual(receipt);
    const replay = await state.checkout(scenario, order, input);
    expect(replay.status).toBe(200);
    expect(replay.data).toEqual({ ...created.data, table: null, idempotent: true });
    const table = await state.request(
      `/restaurants/${scenario.restaurantId}/tables/${string(scenario.table.id)}`,
      undefined,
      { token: scenario.owner.token },
    );
    expect(table.data.active_order_id).toBe(next.id);
    expect(receipt).not.toHaveProperty('staff_id');
  });

  it('allows closing an existing served Order while unpublished, owner-closed and suspended', async () => {
    const scenario = await state.scenario();
    const order = await state.ready(scenario);
    for (const [action, body] of [
      ['publish', { is_published: false }],
      ['online-orders', { accepts_orders: false }],
    ] as const)
      expect(
        (
          await state.request(`/restaurants/${scenario.restaurantId}/${action}`, body, {
            method: 'PATCH',
            token: scenario.owner.token,
          })
        ).status,
      ).toBe(200);
    await state.db
      .collection('restaurants')
      .updateOne(
        { _id: new Types.ObjectId(scenario.restaurantId) },
        { $set: { platform_status: 'suspended' } },
      );
    expect((await state.checkout(scenario, order)).status).toBe(201);
  });

  it('uses the Order snapshot discount/rates and omits cancelled lines from the settled receipt', async () => {
    const scenario = await state.scenario({ tax_rate: 0.08, service_charge_rate: 0.05 });
    const created = await state.pos(scenario, {
      items: [
        { menu_item_id: scenario.menuItem.id, quantity: 2 },
        { menu_item_id: scenario.menuItem.id, quantity: 1, notes: 'Cancelled line' },
      ],
    });
    let order = record(created.data.order);
    order = (
      await state.request(
        `/restaurants/${scenario.restaurantId}/orders/${string(order.id)}/items/${string(orderItems(order)[1].id)}`,
        { expected_version: version(order), cancel_reason: 'No longer needed' },
        { method: 'DELETE', token: scenario.owner.token },
      )
    ).data;
    order = (
      await state.request(
        `/restaurants/${scenario.restaurantId}/orders/${string(order.id)}/discount`,
        { expected_version: version(order), type: 'percent', value: 0.1, reason: 'Loyal customer' },
        { method: 'PATCH', token: scenario.owner.token },
      )
    ).data;
    order = await state.serve(scenario, order);
    const result = await state.checkout(scenario, order);
    expect(result.status).toBe(201);
    expect(record(record(result.data.payment).receipt)).toMatchObject({
      subtotal: 20_000,
      discount_amount: 2_000,
      tax_amount: 1_440,
      service_charge_amount: 900,
      total_amount: 20_340,
    });
    const lines = record(record(result.data.payment).receipt).items;
    expect(lines).toHaveLength(1);
    expect(lines).toEqual([expect.objectContaining({ quantity: 2, total_price: 20_000 })]);
  });

  it('creates the target unique indexes and rejects a second completed Payment for the same Order', async () => {
    const scenario = await state.scenario();
    const order = await state.ready(scenario);
    const result = await state.checkout(scenario, order);
    expect(result.status).toBe(201);
    const indexes = await state.db.collection('payments').indexes();
    expect(indexes).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ key: { restaurant_id: 1, payment_number: 1 }, unique: true }),
        expect.objectContaining({ key: { restaurant_id: 1, idempotency_key: 1 }, unique: true }),
        expect.objectContaining({
          key: { order_id: 1 },
          unique: true,
          partialFilterExpression: { status: 'completed' },
        }),
      ]),
    );
    const stored = await state.db
      .collection('payments')
      .findOne({ order_id: new Types.ObjectId(string(order.id)) });
    if (!stored) throw new Error('Expected committed Payment.');
    await expect(
      state.db.collection('payments').insertOne({
        ...stored,
        _id: new Types.ObjectId(),
        payment_number: `PAY-${randomUUID()}`,
        idempotency_key: randomUUID(),
      }),
    ).rejects.toMatchObject({ code: 11000 });
    expect(
      await state.db
        .collection('payments')
        .countDocuments({ order_id: new Types.ObjectId(string(order.id)) }),
    ).toBe(1);
  });

  it.each(['after Payment insert', 'after Order CAS', 'after table release'])(
    'rolls back the whole checkout %s and permits retry of the same intent',
    async (stage) => {
      const scenario = await state.scenario();
      const order = await state.ready(scenario);
      const input = cashInput(order);
      const orderId = new Types.ObjectId(string(order.id));
      const tableId = new Types.ObjectId(string(scenario.table.id));
      const beforeOrder = await state.db.collection('orders').findOne({ _id: orderId });
      const beforeTable = await state.db.collection('tables').findOne({ _id: tableId });
      if (stage === 'after Payment insert')
        jest
          .spyOn(state.app.get(OrderRepository), 'completeIfVersionMatches')
          .mockRejectedValueOnce(new Error('CAS dependency failed.'));
      else if (stage === 'after Order CAS')
        jest
          .spyOn(state.app.get(TableRepository), 'releaseForOrder')
          .mockRejectedValueOnce(new Error('Release dependency failed.'));
      else
        jest
          .spyOn(state.app.get(TableRepository), 'findInRestaurant')
          .mockRejectedValueOnce(new Error('Read after release failed.'));
      expect((await state.checkout(scenario, order, input)).status).toBe(503);
      expect(await state.db.collection('payments').countDocuments({ order_id: orderId })).toBe(0);
      expect(await state.db.collection('orders').findOne({ _id: orderId })).toEqual(beforeOrder);
      expect(await state.db.collection('tables').findOne({ _id: tableId })).toEqual(beforeTable);
      expect((await state.checkout(scenario, order, input)).status).toBe(201);
    },
  );

  it.each(['CAS conflict', 'E11000 key'])(
    'reconciles a real committed winner after abort with %s without settling or releasing again',
    async (failure) => {
      const scenario = await state.scenario();
      const order = await state.ready(scenario);
      const input = cashInput(order);
      const payments = state.app.get(PaymentRepository);
      const create = jest.spyOn(payments, 'create');
      const complete = jest.spyOn(state.app.get(OrderRepository), 'completeIfVersionMatches');
      const release = jest.spyOn(state.app.get(TableRepository), 'releaseForOrder');
      if (failure === 'CAS conflict') complete.mockResolvedValueOnce(null);
      else
        create.mockRejectedValueOnce(
          new mongo.MongoServerError({
            code: 11000,
            message: 'Duplicate request key.',
            keyPattern: { restaurant_id: 1, idempotency_key: 1 },
          }),
        );
      const barrier = gate();
      const lookup = payments.findByKeyInRestaurant.bind(payments);
      let firstSession: ClientSession | undefined;
      let blockedLookup = false;
      jest
        .spyOn(payments, 'findByKeyInRestaurant')
        .mockImplementation(async (scope, key, session) => {
          if (key === input.idempotency_key) {
            if (session && !firstSession) firstSession = session;
            if (!session && !blockedLookup) {
              blockedLookup = true;
              barrier.arrive();
              await barrier.wait;
            }
          }
          return lookup(scope, key, session);
        });
      const tableId = new Types.ObjectId(string(scenario.table.id));
      const orderId = new Types.ObjectId(string(order.id));
      const beforeTable = await state.db.collection('tables').findOne({ _id: tableId });
      const beforeOrder = await state.db.collection('orders').findOne({ _id: orderId });
      const stale = state.checkout(scenario, order, input);
      try {
        await barrier.reached;
        expect(firstSession?.inTransaction()).toBe(false);
        expect(firstSession?.hasEnded).toBe(true);
        expect(await state.db.collection('payments').countDocuments({ order_id: orderId })).toBe(0);
        expect(await state.db.collection('tables').findOne({ _id: tableId })).toEqual(beforeTable);
        expect(await state.db.collection('orders').findOne({ _id: orderId })).toEqual(beforeOrder);
        const winner = await state.checkout(scenario, order, input);
        expect(winner.status).toBe(201);
        const committedPayment = await state.db
          .collection('payments')
          .findOne({ order_id: orderId });
        const committedOrder = await state.db.collection('orders').findOne({ _id: orderId });
        const committedTable = await state.db.collection('tables').findOne({ _id: tableId });
        const writes = {
          create: create.mock.calls.length,
          complete: complete.mock.calls.length,
          release: release.mock.calls.length,
        };
        barrier.release();
        const replay = await stale;
        expect(replay.status).toBe(200);
        expect(replay.data).toEqual({ ...winner.data, table: null, idempotent: true });
        expect(create).toHaveBeenCalledTimes(writes.create);
        expect(complete).toHaveBeenCalledTimes(writes.complete);
        expect(release).toHaveBeenCalledTimes(writes.release);
        expect(await state.db.collection('payments').findOne({ order_id: orderId })).toEqual(
          committedPayment,
        );
        expect(await state.db.collection('orders').findOne({ _id: orderId })).toEqual(
          committedOrder,
        );
        expect(await state.db.collection('tables').findOne({ _id: tableId })).toEqual(
          committedTable,
        );
      } finally {
        barrier.release();
        await stale;
      }
    },
  );

  it('recovers a successful commit after an unknown response and failed reconciliation without collecting again', async () => {
    const scenario = await state.scenario();
    const order = await state.ready(scenario);
    const input = cashInput(order);
    const transactions = state.app.get(MongoTransactionService);
    const original = transactions.run.bind(transactions);
    jest.spyOn(transactions, 'run').mockImplementationOnce(async (callback) => {
      await original(callback);
      throw Object.assign(new Error('Commit response was lost.'), {
        errorLabels: ['UnknownTransactionCommitResult'],
      });
    });
    const payments = state.app.get(PaymentRepository);
    const lookup = payments.findByKeyInRestaurant.bind(payments);
    let failReconciliation = true;
    jest.spyOn(payments, 'findByKeyInRestaurant').mockImplementation((scope, key, session) => {
      if (!session && failReconciliation) {
        failReconciliation = false;
        return Promise.reject(new Error('Reconciliation read failed.'));
      }
      return lookup(scope, key, session);
    });
    const result = await state.checkout(scenario, order, input);
    expect(result.status).toBe(503);
    expect(result.body.details).toEqual({ reason: 'RESULT_UNKNOWN' });
    const current = await state.getOrder(scenario, string(order.id));
    expect(current.payment_status).toBe('paid');
    const loaded = await state.request(
      `/restaurants/${scenario.restaurantId}/payments/${string(current.payment_id)}`,
      undefined,
      { token: scenario.owner.token },
    );
    expect(loaded.status).toBe(200);
    const replay = await state.checkout(scenario, order, input);
    expect(replay.status).toBe(200);
    expect(replay.data).toMatchObject({
      payment: loaded.data,
      order: current,
      table: null,
      idempotent: true,
    });
    expect(
      await state.db
        .collection('payments')
        .countDocuments({ order_id: new Types.ObjectId(string(order.id)) }),
    ).toBe(1);
  });

  it('preserves a newer table pointer when checkout detects inconsistent fixture data', async () => {
    const scenario = await state.scenario();
    const order = await state.ready(scenario);
    const tableId = new Types.ObjectId(string(scenario.table.id));
    const newerOrderId = new Types.ObjectId();
    await state.db
      .collection('tables')
      .updateOne({ _id: tableId }, { $set: { active_order_id: newerOrderId } });
    const beforeOrder = await state.getOrder(scenario, string(order.id));
    const warn = jest.spyOn(state.app.get(AppLoggerService), 'warn');
    const result = await state.checkout(scenario, order);
    expect(result.status).toBe(409);
    expect(result.body.details).toMatchObject({ reason: 'TABLE_ORDER_MISMATCH' });
    const correlationId = string(result.body.correlationId);
    expect(correlationId).toMatch(/^[A-Za-z0-9._:-]{1,128}$/u);
    expect(warn).toHaveBeenCalledWith(
      'HTTP request rejected',
      expect.objectContaining({
        correlationId,
        method: 'POST',
        path: `/restaurants/${scenario.restaurantId}/orders/${string(order.id)}/payments`,
        statusCode: 409,
        reason: 'TABLE_ORDER_MISMATCH',
      }),
    );
    expect(await state.getOrder(scenario, string(order.id))).toEqual(beforeOrder);
    expect(
      await state.db
        .collection('payments')
        .countDocuments({ order_id: new Types.ObjectId(string(order.id)) }),
    ).toBe(0);
    const table = await state.db.collection('tables').findOne({ _id: tableId });
    expect(table?.active_order_id).toEqual(newerOrderId);
    expect(table?.status).toBe('occupied');
  });

  it('bounds payment-number collision retries and never leaves a partial settlement', async () => {
    const scenario = await state.scenario();
    const order = await state.ready(scenario);
    const payments = state.app.get(PaymentRepository);
    const collision = () =>
      new mongo.MongoServerError({
        code: 11000,
        message: 'Duplicate display number.',
        keyPattern: { restaurant_id: 1, payment_number: 1 },
      });
    const create = jest.spyOn(payments, 'create').mockRejectedValue(collision());
    const input = cashInput(order);
    expect((await state.checkout(scenario, order, input)).status).toBe(503);
    expect(create).toHaveBeenCalledTimes(3);
    expect(
      await state.db
        .collection('payments')
        .countDocuments({ order_id: new Types.ObjectId(string(order.id)) }),
    ).toBe(0);
    expect((await state.getOrder(scenario, string(order.id))).payment_status).toBe('unpaid');
    create.mockRestore();
    expect((await state.checkout(scenario, order, input)).status).toBe(201);
  });
});
