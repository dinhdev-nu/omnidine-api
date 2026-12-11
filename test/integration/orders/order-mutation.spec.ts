import { Types } from 'mongoose';
import { OrderRepository } from 'src/modules/orders/persistence/order.repository';
import { TableRepository } from 'src/modules/tables/persistence/table.repository';
import { record, string } from '../../helpers/auth-test-app';
import { orderItems, orderTestApp, version } from '../../helpers/order-test-app';
import type { OrderScenario, OrderTestApp } from '../../helpers/order-test-app';
import type { TenantActor } from '../../helpers/tenant-test-app';
import { gate } from '../../helpers/tenant-test-app';

describe('Order mutation policies, snapshot totals and version/CAS through real HTTP', () => {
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

  function mutate(
    scenario: OrderScenario,
    order: Record<string, unknown>,
    suffix: string,
    body: Record<string, unknown>,
    actor = scenario.owner,
    method = 'PATCH',
  ) {
    return state.request(
      `/restaurants/${scenario.restaurantId}/orders/${string(order.id)}${suffix}`,
      { expected_version: version(order), ...body },
      { method, token: actor.token },
    );
  }
  async function advance(
    scenario: OrderScenario,
    order: Record<string, unknown>,
    actor: TenantActor,
    statuses: readonly string[],
  ) {
    let current = order;
    const itemId = string(orderItems(current)[0].id);
    for (const status of statuses) {
      const response = await mutate(
        scenario,
        current,
        `/items/${itemId}/status`,
        { status },
        actor,
      );
      expect(response.status).toBe(200);
      current = response.data;
    }
    return current;
  }

  it('confirms pending QR without repricing, records actor/time and rejects direct completion or repeat transitions', async () => {
    const scenario = await state.scenario();
    const staff = await state.fixture();
    await state.staff(scenario.owner, scenario.restaurantId, staff);
    const ack = record((await state.qr(scenario)).data.acknowledgment);
    const pending = await state.getOrder(scenario, string(ack.id));
    expect(
      (
        await mutate(
          scenario,
          pending,
          `/items/${string(orderItems(pending)[0].id)}/status`,
          { status: 'preparing' },
          staff,
        )
      ).status,
    ).toBe(409);
    await state.request(
      `/restaurants/${scenario.restaurantId}/menu/items/${string(scenario.menuItem.id)}`,
      { base_price: 30_000 },
      { method: 'PATCH', token: scenario.owner.token },
    );
    const confirmed = await mutate(scenario, pending, '/status', { status: 'confirmed' }, staff);
    expect(confirmed.status).toBe(200);
    expect(confirmed.data).toMatchObject({
      status: 'confirmed',
      version: 1,
      total_amount: 10_000,
      confirmed_by_user_id: staff.id.toHexString(),
    });
    expect(typeof confirmed.data.confirmed_at).toBe('string');
    expect(orderItems(confirmed.data)[0].unit_price).toBe(10_000);
    expect(
      (await mutate(scenario, confirmed.data, '/status', { status: 'confirmed' }, staff)).status,
    ).toBe(409);
    for (const status of ['completed', 'pending', 'cancelled'])
      expect((await mutate(scenario, confirmed.data, '/status', { status }, staff)).status).toBe(
        400,
      );
  });

  it('adds new snapshot lines at current prices while retaining earlier price and tax/service snapshots', async () => {
    const scenario = await state.scenario({ tax_rate: 0.08, service_charge_rate: 0.05 });
    const original = record((await state.pos(scenario)).data.order);
    await state.request(
      `/restaurants/${scenario.restaurantId}/menu/items/${string(scenario.menuItem.id)}`,
      { base_price: 20_000 },
      { method: 'PATCH', token: scenario.owner.token },
    );
    await state.request(
      `/restaurants/${scenario.restaurantId}`,
      { tax_rate: 0.1, service_charge_rate: 0.1 },
      { method: 'PATCH', token: scenario.owner.token },
    );
    await state.request(
      `/restaurants/${scenario.restaurantId}/online-orders`,
      { accepts_orders: false },
      { method: 'PATCH', token: scenario.owner.token },
    );
    await state.request(
      `/restaurants/${scenario.restaurantId}/publish`,
      { is_published: false },
      { method: 'PATCH', token: scenario.owner.token },
    );
    const added = await mutate(
      scenario,
      original,
      '/items',
      { items: [{ menu_item_id: scenario.menuItem.id, quantity: 2, notes: 'Second batch' }] },
      scenario.owner,
      'POST',
    );
    expect(added.status).toBe(200);
    expect(added.data).toMatchObject({
      version: 1,
      subtotal: 50_000,
      tax_rate: 0.08,
      service_charge_rate: 0.05,
      tax_amount: 4000,
      service_charge_amount: 2500,
      total_amount: 56_500,
    });
    const items = orderItems(added.data);
    expect(items).toHaveLength(2);
    expect(items[0]).toMatchObject({ id: orderItems(original)[0].id, unit_price: 10_000 });
    expect(items[1]).toMatchObject({
      unit_price: 20_000,
      total_price: 40_000,
      notes: 'Second batch',
    });
    expect(items[1].id).not.toBe(items[0].id);
  });

  it('permits notes and quantity reductions during suspension but blocks increases/adds and unavailable items', async () => {
    const scenario = await state.scenario();
    const original = record(
      (
        await state.pos(scenario, {
          items: [{ menu_item_id: scenario.menuItem.id, quantity: 2, notes: 'Initial' }],
        })
      ).data.order,
    );
    const itemPath = `/items/${string(orderItems(original)[0].id)}`;
    await state.db
      .collection('restaurants')
      .updateOne(
        { _id: new Types.ObjectId(scenario.restaurantId) },
        { $set: { platform_status: 'suspended' } },
      );
    const increase = await mutate(scenario, original, itemPath, { quantity: 3 });
    expect(increase.status).toBe(403);
    expect(increase.body.details).toMatchObject({ reason: 'RESTAURANT_SUSPENDED' });
    const add = await mutate(
      scenario,
      original,
      '/items',
      { items: [{ menu_item_id: scenario.menuItem.id, quantity: 1 }] },
      scenario.owner,
      'POST',
    );
    expect(add.status).toBe(403);
    expect(add.body.details).toMatchObject({ reason: 'RESTAURANT_SUSPENDED' });
    const notes = await mutate(scenario, original, itemPath, { notes: null });
    expect(notes.status).toBe(200);
    expect(orderItems(notes.data)[0]).toMatchObject({ quantity: 2, notes: null });
    const reduced = await mutate(scenario, notes.data, itemPath, { quantity: 1 });
    expect(reduced.status).toBe(200);
    expect(orderItems(reduced.data)[0]).toMatchObject({ quantity: 1, notes: null });
    await state.db
      .collection('restaurants')
      .updateOne(
        { _id: new Types.ObjectId(scenario.restaurantId) },
        { $set: { platform_status: 'active' } },
      );
    await state.request(
      `/restaurants/${scenario.restaurantId}/menu/items/${string(scenario.menuItem.id)}/availability`,
      { is_available: false },
      { method: 'PATCH', token: scenario.owner.token },
    );
    expect((await mutate(scenario, reduced.data, itemPath, { quantity: 2 })).status).toBe(409);
    const progressed = await advance(scenario, reduced.data, scenario.owner, [
      'preparing',
      'ready',
      'served',
    ]);
    expect(orderItems(progressed)[0].status).toBe('served');
  });

  it('allows only adjacent progress on confirmed unpaid items and refuses quantity edits after preparation', async () => {
    const scenario = await state.scenario();
    const order = record((await state.pos(scenario)).data.order);
    const itemId = string(orderItems(order)[0].id);
    expect(
      (await mutate(scenario, order, `/items/${itemId}/status`, { status: 'ready' })).status,
    ).toBe(409);
    let current = await advance(scenario, order, scenario.owner, ['preparing']);
    expect(
      (await mutate(scenario, current, `/items/${itemId}`, { notes: 'Too late' })).status,
    ).toBe(409);
    expect(
      (await mutate(scenario, current, `/items/${itemId}/status`, { status: 'preparing' })).status,
    ).toBe(409);
    current = await advance(scenario, current, scenario.owner, ['ready', 'served']);
    expect(
      (
        await mutate(
          scenario,
          current,
          `/items/${itemId}`,
          { cancel_reason: 'Cannot cancel served' },
          scenario.owner,
          'DELETE',
        )
      ).status,
    ).toBe(409);
    expect(
      (await mutate(scenario, current, '/cancel', { cancel_reason: 'Cannot cancel served order' }))
        .status,
    ).toBe(409);
  });

  it('allows valid no-ops without a write/version increment but rejects stale no-ops', async () => {
    const scenario = await state.scenario();
    const order = record((await state.pos(scenario)).data.order);
    const itemPath = `/items/${string(orderItems(order)[0].id)}`;
    const before = await state.db
      .collection('orders')
      .findOne({ _id: new Types.ObjectId(string(order.id)) });
    const noops = await Promise.all([
      mutate(scenario, order, itemPath, { quantity: 1 }),
      mutate(scenario, order, itemPath, { notes: null }),
    ]);
    expect(noops.map((value) => value.status)).toEqual([200, 200]);
    expect(noops.map((value) => value.data.version)).toEqual([0, 0]);
    expect(
      await state.db.collection('orders').findOne({ _id: new Types.ObjectId(string(order.id)) }),
    ).toEqual(before);
    const changed = await mutate(scenario, order, itemPath, { notes: 'Changed' });
    expect(changed.status).toBe(200);
    expect(changed.data.version).toBe(1);
    const stale = await mutate(scenario, order, itemPath, { notes: 'Changed' });
    expect(stale.status).toBe(409);
    expect(stale.body.details).toMatchObject({ reason: 'STALE_VERSION', current_version: 1 });
  });

  it('permits only one conflicting writer with the same expected version under a controlled transaction race', async () => {
    const scenario = await state.scenario();
    const order = record((await state.pos(scenario)).data.order);
    const itemPath = `/items/${string(orderItems(order)[0].id)}`;
    const repository = state.app.get(OrderRepository);
    const update = repository.updateIfVersionMatches.bind(repository);
    const barrier = gate();
    jest.spyOn(repository, 'updateIfVersionMatches').mockImplementationOnce(async (...args) => {
      barrier.arrive();
      await barrier.wait;
      return update(...args);
    });
    const stale = mutate(scenario, order, itemPath, { quantity: 2 });
    try {
      await barrier.reached;
      const winner = await mutate(scenario, order, itemPath, { notes: 'Wins' });
      expect(winner.status).toBe(200);
      barrier.release();
      expect((await stale).status).toBe(409);
      expect(await state.getOrder(scenario, string(order.id))).toEqual(winner.data);
    } finally {
      barrier.release();
      await stale;
    }
  });

  it('applies Owner discount with canonical totals and rolls back item changes invalidating an existing fixed discount', async () => {
    const scenario = await state.scenario();
    const staff = await state.fixture();
    await state.staff(scenario.owner, scenario.restaurantId, staff);
    const original = record(
      (
        await state.pos(scenario, {
          items: [
            { menu_item_id: scenario.menuItem.id, quantity: 6 },
            { menu_item_id: scenario.menuItem.id, quantity: 6 },
          ],
        })
      ).data.order,
    );
    expect(
      (
        await mutate(
          scenario,
          original,
          '/discount',
          { type: 'percent', value: 0.1, reason: 'Staff cannot' },
          staff,
        )
      ).status,
    ).toBe(403);
    const discount = await mutate(scenario, original, '/discount', {
      type: 'fixed',
      value: 100_000,
      reason: 'Owner decision',
    });
    expect(discount.status).toBe(200);
    expect(discount.data).toMatchObject({
      version: 1,
      subtotal: 120_000,
      discount_amount: 100_000,
      total_amount: 20_000,
      discount_by_user_id: scenario.owner.id.toHexString(),
      discount_reason: 'Owner decision',
    });
    const itemPath = `/items/${string(orderItems(original)[0].id)}`;
    for (const [method, body] of [
      ['PATCH', { quantity: 1 }],
      ['DELETE', { cancel_reason: 'No longer wanted' }],
    ] as const) {
      const rejected = await mutate(
        scenario,
        discount.data,
        itemPath,
        body,
        scenario.owner,
        method,
      );
      expect(rejected.status).toBe(409);
      expect(rejected.body.details).toMatchObject({ reason: 'DISCOUNT_INVALID' });
      expect(await state.getOrder(scenario, string(original.id))).toEqual(discount.data);
    }
    const cleared = await mutate(scenario, discount.data, '/discount', {
      type: 'none',
      value: 0,
      reason: 'Clear before editing',
    });
    expect(cleared.status).toBe(200);
    expect((await mutate(scenario, cleared.data, itemPath, { quantity: 1 })).status).toBe(200);
  });

  it('restricts item cancellation by role/progress and rejects the last chargeable line', async () => {
    const scenario = await state.scenario();
    const staff = await state.fixture();
    await state.staff(scenario.owner, scenario.restaurantId, staff);
    const order = record(
      (
        await state.pos(scenario, {
          items: [
            { menu_item_id: scenario.menuItem.id, quantity: 1 },
            { menu_item_id: scenario.menuItem.id, quantity: 2 },
          ],
        })
      ).data.order,
    );
    const current = await advance(scenario, order, scenario.owner, ['preparing']);
    const firstPath = `/items/${string(orderItems(order)[0].id)}`;
    expect(
      (
        await mutate(
          scenario,
          current,
          firstPath,
          { cancel_reason: 'Staff denied' },
          staff,
          'DELETE',
        )
      ).status,
    ).toBe(403);
    const cancelled = await mutate(
      scenario,
      current,
      firstPath,
      { cancel_reason: 'Owner can cancel preparing' },
      scenario.owner,
      'DELETE',
    );
    expect(cancelled.status).toBe(200);
    expect(cancelled.data.total_amount).toBe(20_000);
    expect(orderItems(cancelled.data)[0]).toMatchObject({
      status: 'cancelled',
      cancelled_by_user_id: scenario.owner.id.toHexString(),
      cancel_reason: 'Owner can cancel preparing',
    });
    expect(
      (
        await mutate(
          scenario,
          cancelled.data,
          `/items/${string(orderItems(order)[1].id)}`,
          { cancel_reason: 'Last line' },
          staff,
          'DELETE',
        )
      ).status,
    ).toBe(409);
  });

  it('lets Staff reject QR pending and Owner cancel confirmed while preserving item/money snapshots and releasing exactly its table', async () => {
    const scenario = await state.scenario();
    const staff = await state.fixture();
    await state.staff(scenario.owner, scenario.restaurantId, staff);
    const ack = record((await state.qr(scenario)).data.acknowledgment);
    const pending = await state.getOrder(scenario, string(ack.id));
    const rejected = await mutate(
      scenario,
      pending,
      '/cancel',
      { cancel_reason: 'Cannot serve' },
      staff,
    );
    expect(rejected.status).toBe(200);
    expect(rejected.data).toMatchObject({
      status: 'cancelled',
      version: 1,
      cancelled_by_user_id: staff.id.toHexString(),
      cancel_reason: 'Cannot serve',
      total_amount: pending.total_amount,
      items: pending.items,
    });
    const confirmed = record(
      (await state.pos(scenario, { order_type: 'dine_in', table_id: scenario.table.id })).data
        .order,
    );
    expect(
      (await mutate(scenario, confirmed, '/cancel', { cancel_reason: 'Staff denied' }, staff))
        .status,
    ).toBe(403);
    expect(
      (await mutate(scenario, pending, '/cancel', { cancel_reason: 'Stale repeat' }, staff)).status,
    ).toBe(409);
    const table = await state.request(
      `/restaurants/${scenario.restaurantId}/tables/${string(scenario.table.id)}`,
      undefined,
      { token: scenario.owner.token },
    );
    expect(table.data.active_order_id).toBe(confirmed.id);
    const cancelled = await mutate(scenario, confirmed, '/cancel', {
      cancel_reason: 'Owner cancelled',
    });
    expect(cancelled.status).toBe(200);
    expect(cancelled.data.items).toEqual(confirmed.items);
    const released = await state.request(
      `/restaurants/${scenario.restaurantId}/tables/${string(scenario.table.id)}`,
      undefined,
      { token: scenario.owner.token },
    );
    expect(released.data).toMatchObject({ status: 'available', active_order_id: null });
  });

  it('rolls back Order cancellation when table release fails and never unlinks a newer pointer', async () => {
    const scenario = await state.scenario();
    const order = record(
      (await state.pos(scenario, { order_type: 'dine_in', table_id: scenario.table.id })).data
        .order,
    );
    const newPointer = new Types.ObjectId();
    await state.db
      .collection('tables')
      .updateOne(
        { _id: new Types.ObjectId(string(scenario.table.id)) },
        { $set: { active_order_id: newPointer } },
      );
    const rejected = await mutate(scenario, order, '/cancel', {
      cancel_reason: 'Pointer mismatch',
    });
    expect(rejected.status).toBe(409);
    expect(await state.getOrder(scenario, string(order.id))).toEqual(order);
    const table = await state.db
      .collection('tables')
      .findOne({ _id: new Types.ObjectId(string(scenario.table.id)) });
    expect(table?.active_order_id).toEqual(newPointer);
    const takeaway = record((await state.pos(scenario)).data.order);
    const release = jest.spyOn(state.app.get(TableRepository), 'releaseForOrder');
    expect(
      (await mutate(scenario, takeaway, '/cancel', { cancel_reason: 'Takeaway cancelled' })).status,
    ).toBe(200);
    expect(release).not.toHaveBeenCalled();
  });

  it('rejects all mutations on paid or terminal Orders even when cancelled remains unpaid', async () => {
    const scenario = await state.scenario();
    for (const fields of [
      { status: 'completed', payment_status: 'paid' },
      { status: 'cancelled', payment_status: 'unpaid' },
      { status: 'confirmed', payment_status: 'paid' },
    ]) {
      const order = record((await state.pos(scenario)).data.order);
      await state.db
        .collection('orders')
        .updateOne({ _id: new Types.ObjectId(string(order.id)) }, { $set: fields });
      const itemPath = `/items/${string(orderItems(order)[0].id)}`;
      for (const [suffix, body, method] of [
        [itemPath, { notes: 'Denied' }, 'PATCH'],
        [`${itemPath}/status`, { status: 'preparing' }, 'PATCH'],
        [itemPath, { cancel_reason: 'Denied' }, 'DELETE'],
        ['/items', { items: [{ menu_item_id: scenario.menuItem.id, quantity: 1 }] }, 'POST'],
        ['/discount', { type: 'none', value: 0, reason: 'Denied' }, 'PATCH'],
        ['/cancel', { cancel_reason: 'Denied' }, 'PATCH'],
      ] as const)
        expect((await mutate(scenario, order, suffix, body, scenario.owner, method)).status).toBe(
          409,
        );
    }
  });
});
