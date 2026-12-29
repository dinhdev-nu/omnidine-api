import { randomUUID } from 'node:crypto';
import { mongo, Types } from 'mongoose';
import type { ClientSession } from 'mongoose';
import { AppConfigService } from 'src/config/config.service';
import { OrderRepository } from 'src/modules/orders/persistence/order.repository';
import { RestaurantRepository } from 'src/modules/restaurants/persistence/restaurant.repository';
import { TableRepository } from 'src/modules/tables/persistence/table.repository';
import { record, string } from '../../helpers/auth-test-app';
import { orderItems, orderTestApp } from '../../helpers/order-test-app';
import type { OrderTestApp } from '../../helpers/order-test-app';
import { gate } from '../../helpers/tenant-test-app';

describe('Order creation, snapshots and idempotency through HTTP and Mongo transactions', () => {
  let state: OrderTestApp;
  beforeAll(async () => {
    state = await orderTestApp();
  }, 30_000);
  beforeEach(async () => {
    await state.clearIpQuotas();
  });
  afterEach(() => jest.restoreAllMocks());
  afterAll(async () => {
    if (state) await state.close();
  });

  it('applies the configured IP quota to QR creates and replays before claiming another table', async () => {
    const scenario = await state.scenario();
    const requestId = randomUUID();
    const config = state.app.get(AppConfigService);
    jest
      .spyOn(config, 'throttler', 'get')
      .mockReturnValue({ ...config.throttler, public_order_limit: 3, public_order_ttl: 15000 });
    for (let index = 0; index < 3; index++) {
      const result = await state.qr(scenario, { request_id: requestId });
      expect(result.status).toBe(index === 0 ? 201 : 200);
    }
    const table = await state.table(scenario.owner, scenario.restaurantId);
    const limited = await state.qr(scenario, { qr_code: table.qr_code });
    expect(limited.status).toBe(429);
    expect(limited.body.errorCode).toBe('RATELIMIT_001');
    expect(Number(limited.retryAfter)).toBeGreaterThan(0);
    expect(Number(limited.retryAfter)).toBeLessThanOrEqual(15);
    const current = await state.request(
      `/restaurants/${scenario.restaurantId}/tables/${string(table.id)}`,
      undefined,
      { token: scenario.owner.token },
    );
    expect(current.data).toMatchObject({ status: 'available', active_order_id: null });
    expect(
      await state.db.collection('orders').countDocuments({
        restaurant_id: new Types.ObjectId(scenario.restaurantId),
      }),
    ).toBe(1);
  });

  it('creates POS dine-in and takeaway from server snapshots and QR as pending with a public acknowledgment', async () => {
    const scenario = await state.scenario({ tax_rate: 0.08, service_charge_rate: 0.05 });
    const takeaway = await state.pos(scenario, { customer_name: 'Guest', customer_phone: null });
    expect(takeaway.status).toBe(201);
    expect(takeaway.data.idempotent).toBe(false);
    const order = record(takeaway.data.order);
    expect(order).toMatchObject({
      restaurant_id: scenario.restaurantId,
      source: 'pos',
      status: 'confirmed',
      payment_status: 'unpaid',
      created_by_user_id: scenario.owner.id.toHexString(),
      confirmed_by_user_id: scenario.owner.id.toHexString(),
      table_id: null,
      table_snapshot: null,
      version: 0,
      subtotal: 10_000,
      tax_amount: 800,
      service_charge_amount: 500,
      total_amount: 11_300,
      currency: 'VND',
    });
    expect(orderItems(order)[0]).toMatchObject({
      menu_item_id: scenario.menuItem.id,
      item_name: scenario.menuItem.name,
      unit_price: 10_000,
      quantity: 1,
      total_price: 10_000,
      status: 'pending',
    });
    const dineIn = await state.pos(scenario, {
      order_type: 'dine_in',
      table_id: scenario.table.id,
    });
    expect(dineIn.status).toBe(201);
    const dineOrder = record(dineIn.data.order);
    const table = await state.request(
      `/restaurants/${scenario.restaurantId}/tables/${string(scenario.table.id)}`,
      undefined,
      { token: scenario.owner.token },
    );
    expect(table.data).toMatchObject({ status: 'occupied', active_order_id: dineOrder.id });
    const secondTable = await state.table(scenario.owner, scenario.restaurantId);
    const qr = await state.qr(scenario, { qr_code: secondTable.qr_code });
    expect(qr.status).toBe(201);
    const ack = record(qr.data.acknowledgment);
    expect(Object.keys(ack).sort()).toEqual([
      'created_at',
      'currency',
      'id',
      'order_number',
      'status',
      'table',
      'total_amount',
    ]);
    expect(ack).toMatchObject({ status: 'pending', total_amount: 11_300, currency: 'VND' });
    const pending = await state.getOrder(scenario, string(ack.id));
    expect(pending).toMatchObject({
      source: 'qr',
      status: 'pending',
      created_by_user_id: null,
      confirmed_by_user_id: null,
      confirmed_at: null,
      customer_name: null,
    });
    expect(pending).not.toHaveProperty('request_fingerprint');
    expect(pending).not.toHaveProperty('qr_token_hash');
  });

  it('replays simultaneous POS requests exactly once and compares the original actor and ordered payload', async () => {
    const scenario = await state.scenario();
    const requestId = randomUUID();
    const input = { request_id: requestId, order_type: 'dine_in', table_id: scenario.table.id };
    const results = await Promise.all([state.pos(scenario, input), state.pos(scenario, input)]);
    expect(results.map((value) => value.status).sort()).toEqual([200, 201]);
    expect(results.map((value) => record(value.data.order).id)).toEqual([
      record(results[0].data.order).id,
      record(results[0].data.order).id,
    ]);
    expect(
      await state.db.collection('orders').countDocuments({
        restaurant_id: new Types.ObjectId(scenario.restaurantId),
        request_id: requestId,
      }),
    ).toBe(1);
    expect((await state.pos(scenario, { ...input, notes: 'Changed intention' })).status).toBe(409);
    const staff = await state.fixture();
    await state.staff(scenario.owner, scenario.restaurantId, staff);
    expect((await state.pos(scenario, input, staff)).status).toBe(409);
    const replay = await state.pos(scenario, input);
    expect(replay.status).toBe(200);
    expect(replay.data.idempotent).toBe(true);
  });

  it('returns current POS state on replay after cancellation and closed receiving without reclaiming the table', async () => {
    const scenario = await state.scenario();
    const input = { request_id: randomUUID(), order_type: 'dine_in', table_id: scenario.table.id };
    const order = record((await state.pos(scenario, input)).data.order);
    const path = `/restaurants/${scenario.restaurantId}/orders/${string(order.id)}`;
    const cancelled = await state.request(
      `${path}/cancel`,
      { expected_version: 0, cancel_reason: 'Guest left' },
      { method: 'PATCH', token: scenario.owner.token },
    );
    expect(cancelled.status).toBe(200);
    const newOrder = record(
      (await state.pos(scenario, { order_type: 'dine_in', table_id: scenario.table.id })).data
        .order,
    );
    await state.request(
      `/restaurants/${scenario.restaurantId}/online-orders`,
      { accepts_orders: false },
      { method: 'PATCH', token: scenario.owner.token },
    );
    const replay = await state.pos(scenario, input);
    expect(replay.status).toBe(200);
    expect(replay.data).toMatchObject({
      idempotent: true,
      order: { id: order.id, status: 'cancelled', version: 1 },
    });
    const table = await state.request(
      `/restaurants/${scenario.restaurantId}/tables/${string(scenario.table.id)}`,
      undefined,
      { token: scenario.owner.token },
    );
    expect(table.data.active_order_id).toBe(newOrder.id);
  });

  it('keeps QR writes independent across restaurants and releases the next request after an error', async () => {
    const a = await state.scenario();
    const b = await state.scenario();
    const blocked = gate();
    const queued = gate();
    const touches = jest
      .spyOn(state.app.get(RestaurantRepository), 'touchActive')
      .mockImplementationOnce(async () => {
        blocked.arrive();
        await blocked.wait;
        throw new Error('Simulated failed write');
      });
    const first = state.qr(a);
    await blocked.reached;
    const tables = state.app.get(TableRepository);
    const lookup = tables.restaurantForQr.bind(tables);
    jest.spyOn(tables, 'restaurantForQr').mockImplementationOnce(async (qrCode) => {
      const id = await lookup(qrCode);
      queued.arrive();
      return id;
    });
    const second = state.qr(a);
    try {
      await queued.reached;
      expect((await state.qr(b)).status).toBe(201);
      expect(touches).toHaveBeenCalledTimes(2);
    } finally {
      blocked.release();
      await Promise.all([first, second]);
    }
    expect((await first).status).toBe(503);
    expect((await second).status).toBe(201);
    expect(
      await state.db.collection('orders').countDocuments({
        restaurant_id: new Types.ObjectId(a.restaurantId),
      }),
    ).toBe(1);
  });

  it('revalidates the QR in the transaction if the table code changed after the initial lookup', async () => {
    const scenario = await state.scenario();
    const tables = state.app.get(TableRepository);
    const lookup = tables.restaurantForQr.bind(tables);
    jest.spyOn(tables, 'restaurantForQr').mockImplementationOnce(async (qrCode) => {
      const id = await lookup(qrCode);
      const rotated = await state.request(
        `/restaurants/${scenario.restaurantId}/tables/${string(scenario.table.id)}/qr`,
        { expected_qr_code: qrCode },
        { token: scenario.owner.token },
      );
      expect(rotated.status).toBe(200);
      return id;
    });
    const stale = await state.qr(scenario);
    expect(stale.status).toBe(404);
    expect(stale.body.details).toMatchObject({ reason: 'QR_INVALID' });
    expect(
      await state.db.collection('orders').countDocuments({
        restaurant_id: new Types.ObjectId(scenario.restaurantId),
      }),
    ).toBe(0);
  });

  it('replays only the immutable QR acknowledgment after rotate, cancellation and a new table occupant', async () => {
    const scenario = await state.scenario();
    const input = { request_id: randomUUID(), qr_code: scenario.table.qr_code };
    const results = await Promise.all([state.qr(scenario, input), state.qr(scenario, input)]);
    expect(results.map((value) => value.status).sort()).toEqual([200, 201]);
    const ack = record(results[0].data.acknowledgment);
    expect(results[1].data.acknowledgment).toEqual(ack);
    const cancelled = await state.request(
      `/restaurants/${scenario.restaurantId}/orders/${string(ack.id)}/cancel`,
      { expected_version: 0, cancel_reason: 'Rejected' },
      { method: 'PATCH', token: scenario.owner.token },
    );
    expect(cancelled.status).toBe(200);
    const rotated = await state.request(
      `/restaurants/${scenario.restaurantId}/tables/${string(scenario.table.id)}/qr`,
      { expected_qr_code: scenario.table.qr_code },
      { token: scenario.owner.token },
    );
    expect(rotated.status).toBe(200);
    const next = await state.qr(scenario, { qr_code: rotated.data.qr_code });
    expect(next.status).toBe(201);
    const replay = await state.qr(scenario, input);
    expect(replay.status).toBe(200);
    expect(replay.data).toEqual({ acknowledgment: ack, idempotent: true });
    expect((await state.qr(scenario, { ...input, notes: 'Changed' })).status).toBe(409);
    for (const qrCode of [input.qr_code, randomUUID()]) {
      const invalid = await state.qr(scenario, { qr_code: qrCode });
      expect(invalid.status).toBe(404);
      expect(invalid.body).toMatchObject({
        errorCode: 'RESOURCE_001',
        details: { reason: 'QR_INVALID' },
      });
    }
    const table = await state.request(
      `/restaurants/${scenario.restaurantId}/tables/${string(scenario.table.id)}`,
      undefined,
      { token: scenario.owner.token },
    );
    expect(table.data.active_order_id).toBe(record(next.data.acknowledgment).id);
  });

  it('permits one different-key POS/QR contender per table and rolls back a failed insert after claim', async () => {
    const scenario = await state.scenario();
    const results = await Promise.all([
      state.pos(scenario, { order_type: 'dine_in', table_id: scenario.table.id }),
      state.qr(scenario),
      state.qr(scenario),
    ]);
    expect(results.map((value) => value.status).sort()).toEqual([201, 409, 409]);
    expect(
      await state.db
        .collection('orders')
        .countDocuments({ restaurant_id: new Types.ObjectId(scenario.restaurantId) }),
    ).toBe(1);
    const fresh = await state.table(scenario.owner, scenario.restaurantId);
    jest
      .spyOn(state.app.get(OrderRepository), 'create')
      .mockRejectedValueOnce(new Error('Insert failed after table claim.'));
    const failed = await state.pos(scenario, { order_type: 'dine_in', table_id: fresh.id });
    expect(failed.status).toBe(503);
    const table = await state.request(
      `/restaurants/${scenario.restaurantId}/tables/${string(fresh.id)}`,
      undefined,
      { token: scenario.owner.token },
    );
    expect(table.data).toMatchObject({ status: 'available', active_order_id: null });
    expect(
      await state.db
        .collection('orders')
        .countDocuments({ restaurant_id: new Types.ObjectId(scenario.restaurantId) }),
    ).toBe(1);
  });

  it('replays a winning request when Mongo retries a stale transaction callback', async () => {
    const scenario = await state.scenario();
    const input = { request_id: randomUUID(), order_type: 'dine_in', table_id: scenario.table.id };
    const barrier = gate();
    const restaurants = state.app.get(RestaurantRepository);
    const original = restaurants.touchActive.bind(restaurants);
    jest.spyOn(restaurants, 'touchActive').mockImplementationOnce(async (...args) => {
      barrier.arrive();
      await barrier.wait;
      return original(...args);
    });
    const stale = state.pos(scenario, input);
    try {
      await barrier.reached;
      const winner = await state.pos(scenario, input);
      expect(winner.status).toBe(201);
      barrier.release();
      const reconciled = await stale;
      expect(reconciled.status).toBe(200);
      expect(reconciled.data).toEqual({ order: winner.data.order, idempotent: true });
    } finally {
      barrier.release();
      await stale;
    }
  });

  it.each(['TABLE_BUSY', 'E11000 request key'])(
    'replays the committed winner after aborting with %s without rewriting the Order or table',
    async (failure) => {
      const scenario = await state.scenario();
      const input = {
        request_id: randomUUID(),
        order_type: 'dine_in',
        table_id: scenario.table.id,
      };
      const occupant =
        failure === 'TABLE_BUSY'
          ? record(
              (await state.pos(scenario, { order_type: 'dine_in', table_id: scenario.table.id }))
                .data.order,
            )
          : null;
      const restaurantId = new Types.ObjectId(scenario.restaurantId);
      const tableId = new Types.ObjectId(string(scenario.table.id));
      const beforeTable = await state.db.collection('tables').findOne({ _id: tableId });
      const beforeRestaurant = await state.db
        .collection('restaurants')
        .findOne({ _id: restaurantId });
      const orders = state.app.get(OrderRepository);
      const create = jest.spyOn(orders, 'create');
      const claim = jest.spyOn(state.app.get(TableRepository), 'claimAvailableTable');
      if (failure === 'E11000 request key')
        create.mockRejectedValueOnce(
          new mongo.MongoServerError({
            message: 'Duplicate restaurant request key.',
            code: 11000,
            keyPattern: { restaurant_id: 1, request_id: 1 },
            keyValue: { restaurant_id: restaurantId, request_id: input.request_id },
          }),
        );
      const barrier = gate();
      const lookup = orders.findByRequestInRestaurant.bind(orders);
      let firstSession: ClientSession | undefined;
      let blockedLookup = false;
      jest
        .spyOn(orders, 'findByRequestInRestaurant')
        .mockImplementation(async (scope, requestId, session) => {
          if (requestId === input.request_id) {
            if (session && firstSession === undefined) firstSession = session;
            if (!session && !blockedLookup) {
              blockedLookup = true;
              // Block only after Mongo has aborted and released the loser's write locks.
              barrier.arrive();
              await barrier.wait;
            }
          }
          return lookup(scope, requestId, session);
        });
      const stale = state.pos(scenario, input);
      try {
        await barrier.reached;
        expect(firstSession?.inTransaction()).toBe(false);
        expect(firstSession?.hasEnded).toBe(true);
        expect(await state.db.collection('tables').findOne({ _id: tableId })).toEqual(beforeTable);
        expect(await state.db.collection('restaurants').findOne({ _id: restaurantId })).toEqual(
          beforeRestaurant,
        );
        expect(
          await state.db.collection('orders').countDocuments({
            restaurant_id: restaurantId,
            request_id: input.request_id,
          }),
        ).toBe(0);
        expect(create).toHaveBeenCalledTimes(failure === 'TABLE_BUSY' ? 0 : 1);
        expect(claim).toHaveBeenCalledTimes(failure === 'TABLE_BUSY' ? 0 : 1);
        if (occupant)
          expect(
            (
              await state.request(
                `/restaurants/${scenario.restaurantId}/orders/${string(occupant.id)}/cancel`,
                { expected_version: 0, cancel_reason: 'Release the previous table visit.' },
                { method: 'PATCH', token: scenario.owner.token },
              )
            ).status,
          ).toBe(200);
        const winner = await state.pos(scenario, input);
        expect(winner.status).toBe(201);
        const winnerId = new Types.ObjectId(string(record(winner.data.order).id));
        const committedOrder = await state.db.collection('orders').findOne({ _id: winnerId });
        const committedTable = await state.db.collection('tables').findOne({ _id: tableId });
        const writes = { create: create.mock.calls.length, claim: claim.mock.calls.length };
        barrier.release();
        const replay = await stale;
        expect(replay.status).toBe(200);
        expect(replay.data).toEqual({ order: winner.data.order, idempotent: true });
        expect(create).toHaveBeenCalledTimes(writes.create);
        expect(claim).toHaveBeenCalledTimes(writes.claim);
        expect(await state.db.collection('orders').findOne({ _id: winnerId })).toEqual(
          committedOrder,
        );
        expect(await state.db.collection('tables').findOne({ _id: tableId })).toEqual(
          committedTable,
        );
        expect(
          await state.db.collection('orders').countDocuments({
            restaurant_id: restaurantId,
            request_id: input.request_id,
          }),
        ).toBe(1);
      } finally {
        barrier.release();
        await stale;
      }
    },
  );

  it('separates POS publication from receiving and enforces QR/public, saleability and platform gates', async () => {
    const scenario = await state.scenario();
    await state.request(
      `/restaurants/${scenario.restaurantId}/publish`,
      { is_published: false },
      { method: 'PATCH', token: scenario.owner.token },
    );
    expect((await state.pos(scenario)).status).toBe(201);
    const hidden = await state.qr(scenario);
    expect(hidden.status).toBe(404);
    expect(hidden.body.details).toMatchObject({ reason: 'NOT_FOUND' });
    await state.request(
      `/restaurants/${scenario.restaurantId}/publish`,
      { is_published: true },
      { method: 'PATCH', token: scenario.owner.token },
    );
    await state.request(
      `/restaurants/${scenario.restaurantId}/online-orders`,
      { accepts_orders: false },
      { method: 'PATCH', token: scenario.owner.token },
    );
    for (const result of [await state.pos(scenario), await state.qr(scenario)]) {
      expect(result.status).toBe(403);
      expect(result.body.details).toMatchObject({ reason: 'OWNER_CLOSED' });
    }
    await state.request(
      `/restaurants/${scenario.restaurantId}/online-orders`,
      { accepts_orders: true },
      { method: 'PATCH', token: scenario.owner.token },
    );
    await state.db
      .collection('restaurants')
      .updateOne(
        { _id: new Types.ObjectId(scenario.restaurantId) },
        { $set: { platform_status: 'suspended' } },
      );
    const suspended = await state.pos(scenario);
    expect(suspended.status).toBe(403);
    expect(suspended.body.details).toMatchObject({ reason: 'RESTAURANT_SUSPENDED' });
    const suspendedQr = await state.qr(scenario);
    expect(suspendedQr.status).toBe(403);
    expect(suspendedQr.body.details).toMatchObject({ reason: 'RESTAURANT_SUSPENDED' });
    await state.db
      .collection('restaurants')
      .updateOne(
        { _id: new Types.ObjectId(scenario.restaurantId) },
        { $set: { platform_status: 'active' } },
      );
    await state.request(
      `/restaurants/${scenario.restaurantId}/menu/categories/${string(scenario.category.id)}`,
      { is_active: false },
      { method: 'PATCH', token: scenario.owner.token },
    );
    expect((await state.pos(scenario)).status).toBe(409);
    expect((await state.qr(scenario)).status).toBe(409);
  });

  it('retries only display-number collisions within the three-attempt bound and rolls back every failed claim', async () => {
    const scenario = await state.scenario();
    const repository = state.app.get(OrderRepository);
    const original = repository.create.bind(repository);
    const collision = () =>
      Object.assign(new Error('Duplicate display number.'), {
        code: 11000,
        keyPattern: { restaurant_id: 1, order_number: 1 },
      });
    const create = jest
      .spyOn(repository, 'create')
      .mockRejectedValueOnce(collision())
      .mockRejectedValueOnce(collision())
      .mockImplementationOnce(original);
    const created = await state.pos(scenario, {
      order_type: 'dine_in',
      table_id: scenario.table.id,
    });
    expect(created.status).toBe(201);
    expect(create).toHaveBeenCalledTimes(3);
    expect(
      await state.db
        .collection('orders')
        .countDocuments({ restaurant_id: new Types.ObjectId(scenario.restaurantId) }),
    ).toBe(1);
    create.mockReset().mockRejectedValue(collision());
    const available = await state.table(scenario.owner, scenario.restaurantId);
    expect(
      (await state.pos(scenario, { order_type: 'dine_in', table_id: available.id })).status,
    ).toBe(503);
    expect(create).toHaveBeenCalledTimes(3);
    const table = await state.request(
      `/restaurants/${scenario.restaurantId}/tables/${string(available.id)}`,
      undefined,
      { token: scenario.owner.token },
    );
    expect(table.data).toMatchObject({ status: 'available', active_order_id: null });
    expect(
      await state.db
        .collection('orders')
        .countDocuments({ restaurant_id: new Types.ObjectId(scenario.restaurantId) }),
    ).toBe(1);
  });

  it('reports unavailable reconciliation without inventing a creation result and allows the same intent to be retried', async () => {
    const scenario = await state.scenario();
    const input = { request_id: randomUUID(), order_type: 'dine_in', table_id: scenario.table.id };
    const repository = state.app.get(OrderRepository);
    const lookup = repository.findByRequestInRestaurant.bind(repository);
    jest
      .spyOn(repository, 'findByRequestInRestaurant')
      .mockImplementationOnce(lookup)
      .mockRejectedValueOnce(new Error('Reconciliation is unavailable.'));
    jest.spyOn(repository, 'create').mockRejectedValueOnce(new Error('Insert failed.'));
    const failure = await state.pos(scenario, input);
    expect(failure.status).toBe(503);
    expect(failure.data).not.toHaveProperty('order');
    expect(failure.body.details).toMatchObject({ reason: 'DEPENDENCY_UNAVAILABLE' });
    expect(
      await state.db
        .collection('orders')
        .countDocuments({ restaurant_id: new Types.ObjectId(scenario.restaurantId) }),
    ).toBe(0);
    const created = await state.pos(scenario, input);
    expect(created.status).toBe(201);
    const replay = await state.pos(scenario, input);
    expect(replay.status).toBe(200);
    expect(replay.data).toEqual({ order: created.data.order, idempotent: true });
  });

  it('normalizes UUID/ObjectId casing and omitted nullable values without sorting or merging item intentions', async () => {
    const scenario = await state.scenario();
    const requestId = randomUUID();
    const items = [
      { menu_item_id: string(scenario.menuItem.id).toUpperCase(), quantity: 1 },
      { menu_item_id: scenario.menuItem.id, quantity: 1, notes: 'Separate batch' },
    ];
    const created = await state.pos(scenario, { request_id: requestId.toUpperCase(), items });
    expect(created.status).toBe(201);
    const order = record(created.data.order);
    expect(orderItems(order)).toHaveLength(2);
    const normalized = [
      { menu_item_id: scenario.menuItem.id, quantity: 1, notes: null },
      { menu_item_id: scenario.menuItem.id, quantity: 1, notes: 'Separate batch' },
    ];
    const replay = await state.pos(scenario, {
      request_id: requestId,
      items: normalized,
      notes: null,
      customer_name: null,
      customer_phone: null,
    });
    expect(replay.status).toBe(200);
    expect(replay.data.order).toEqual(order);
    expect(
      (await state.pos(scenario, { request_id: requestId, items: [...normalized].reverse() }))
        .status,
    ).toBe(409);
  });

  it('allows Owner history and POS replay after archive while denying new orders and former Staff access', async () => {
    const scenario = await state.scenario();
    const staff = await state.fixture();
    await state.staff(scenario.owner, scenario.restaurantId, staff);
    const input = { request_id: randomUUID() };
    const order = record((await state.pos(scenario, input)).data.order);
    const path = `/restaurants/${scenario.restaurantId}/orders/${string(order.id)}`;
    expect(
      (
        await state.request(
          `${path}/cancel`,
          { expected_version: 0, cancel_reason: 'Closed before archive' },
          { method: 'PATCH', token: scenario.owner.token },
        )
      ).status,
    ).toBe(200);
    expect(
      (
        await state.request(`/restaurants/${scenario.restaurantId}`, undefined, {
          method: 'DELETE',
          token: scenario.owner.token,
        })
      ).status,
    ).toBe(200);
    expect((await state.request(path, undefined, { token: scenario.owner.token })).status).toBe(
      200,
    );
    const replay = await state.pos(scenario, input);
    expect(replay.status).toBe(200);
    expect(record(replay.data.order).status).toBe('cancelled');
    expect((await state.pos(scenario)).status).toBe(409);
    expect((await state.request(path, undefined, { token: staff.token })).status).toBe(404);
  });

  it('prevents an actual create from committing after archive or table disable wins the shared transaction guard', async () => {
    for (const action of ['archive', 'disable']) {
      const scenario = await state.scenario();
      const barrier = gate();
      const restaurants = state.app.get(RestaurantRepository);
      const touch = restaurants.touchActive.bind(restaurants);
      const spy = jest.spyOn(restaurants, 'touchActive').mockImplementationOnce(async (...args) => {
        barrier.arrive();
        await barrier.wait;
        return touch(...args);
      });
      const pending = state.pos(scenario, { order_type: 'dine_in', table_id: scenario.table.id });
      try {
        await barrier.reached;
        const winner =
          action === 'archive'
            ? await state.request(`/restaurants/${scenario.restaurantId}`, undefined, {
                method: 'DELETE',
                token: scenario.owner.token,
              })
            : await state.request(
                `/restaurants/${scenario.restaurantId}/tables/${string(scenario.table.id)}/toggle`,
                { is_active: false },
                { method: 'PATCH', token: scenario.owner.token },
              );
        expect(winner.status).toBe(200);
        barrier.release();
        expect((await pending).status).toBe(409);
        expect(
          await state.db
            .collection('orders')
            .countDocuments({ restaurant_id: new Types.ObjectId(scenario.restaurantId) }),
        ).toBe(0);
        const table = await state.db
          .collection('tables')
          .findOne({ _id: new Types.ObjectId(string(scenario.table.id)) });
        expect(table).toMatchObject({ status: 'available', active_order_id: null });
      } finally {
        barrier.release();
        await pending;
        spy.mockRestore();
      }
    }
  });

  it('rejects archive and table disable when an actual creation commits first', async () => {
    for (const action of ['archive', 'disable']) {
      const scenario = await state.scenario();
      const barrier = gate();
      const restaurants = state.app.get(RestaurantRepository);
      const touch = restaurants.touchActive.bind(restaurants);
      const spy = jest.spyOn(restaurants, 'touchActive').mockImplementationOnce(async (...args) => {
        barrier.arrive();
        await barrier.wait;
        return touch(...args);
      });
      const pending =
        action === 'archive'
          ? state.request(`/restaurants/${scenario.restaurantId}`, undefined, {
              method: 'DELETE',
              token: scenario.owner.token,
            })
          : state.request(
              `/restaurants/${scenario.restaurantId}/tables/${string(scenario.table.id)}/toggle`,
              { is_active: false },
              { method: 'PATCH', token: scenario.owner.token },
            );
      try {
        await barrier.reached;
        const winner = await state.pos(scenario, {
          order_type: 'dine_in',
          table_id: scenario.table.id,
        });
        expect(winner.status).toBe(201);
        barrier.release();
        expect((await pending).status).toBe(409);
        const table = await state.request(
          `/restaurants/${scenario.restaurantId}/tables/${string(scenario.table.id)}`,
          undefined,
          { token: scenario.owner.token },
        );
        expect(table.data).toMatchObject({
          is_active: true,
          status: 'occupied',
          active_order_id: record(winner.data.order).id,
        });
      } finally {
        barrier.release();
        await pending;
        spy.mockRestore();
      }
    }
  });
});
