import { createHash, randomUUID } from 'node:crypto';
import { Types } from 'mongoose';
import { AppConfigService } from 'src/config/config.service';
import { record, string } from '../../helpers/auth-test-app';
import { rows } from '../../helpers/catalog-test-app';
import { orderItems, orderTestApp } from '../../helpers/order-test-app';
import type { OrderTestApp } from '../../helpers/order-test-app';

describe('Order HTTP contracts, tenant authorization and query boundaries', () => {
  let state: OrderTestApp;
  beforeAll(async () => {
    state = await orderTestApp();
  }, 30_000);
  beforeEach(async () => {
    await state.clearIpQuotas();
  });
  afterAll(async () => {
    if (state) await state.close();
  });

  it('isolates the shared loopback quota between cases without clearing unrelated Redis counters', async () => {
    const scenario = await state.scenario();
    const hash = createHash('sha256').update('global:ip:127.0.0.1').digest('hex');
    const globalKey = `omnidine:throttle:global:${hash}`;
    const unrelatedKey = `omnidine:throttle:test-isolation:${randomUUID()}`;
    const path = `/public/restaurants/${string(scenario.restaurant.slug)}`;
    try {
      const quota = state.app.get(AppConfigService).throttler;
      await state.redis.client.set(globalKey, String(quota.limit), 'PX', quota.ttl);
      await state.redis.client.set(unrelatedKey, '7', 'PX', quota.ttl);
      const blocked = await state.request(path);
      expect(blocked.status).toBe(429);
      expect(Number(blocked.retryAfter)).toBeGreaterThan(0);
      await state.clearIpQuotas();
      expect((await state.request(path)).status).toBe(200);
      expect(await state.redis.client.get(unrelatedKey)).toBe('7');
    } finally {
      await state.redis.client.del(globalKey, `${globalKey}:block`, unrelatedKey);
    }
  });

  it('guards QR, POS and additions against stale quotes without breaking replay', async () => {
    const scenario = await state.scenario({ tax_rate: 0.08, service_charge_rate: 0.02 });
    const path = `/restaurants/${scenario.restaurantId}/orders`;
    const token = scenario.owner.token;
    const items = [{ menu_item_id: scenario.menuItem.id, quantity: 1 }];
    const qr = { items, qr_code: scenario.table.qr_code, request_id: randomUUID() };
    const pos = { items, order_type: 'takeaway', request_id: randomUUID() };
    const stale = { 'X-Order-Quote': '80000,20000,9999' };
    const headers = { 'X-Order-Quote': '80000,20000,10000' };
    const blocked = await state.request('/public/orders', qr, { headers: stale });
    expect(blocked.status).toBe(409);
    expect(blocked.body.details).toMatchObject({ reason: 'QUOTE_CHANGED' });
    expect(
      (await state.request(path, pos, { token, headers: { 'X-Order-Quote': '0,20000,10000' } }))
        .status,
    ).toBe(409);
    expect((await state.request('/public/orders', qr, { headers })).status).toBe(201);
    expect((await state.request('/public/orders', qr, { headers: stale })).status).toBe(200);
    const created = await state.request(path, pos, { token, headers });
    expect(created.status).toBe(201);
    expect((await state.request(path, pos, { token, headers: stale })).status).toBe(200);
    const order = record(created.data.order);
    const append = `${path}/${string(order.id)}/items`;
    const body = { items, expected_version: 0 };
    expect((await state.request(append, body, { token, headers: stale })).status).toBe(409);
    expect((await state.request(append, body, { token, headers })).status).toBe(200);
  });

  it('rejects invalid create payloads, request unions and client-owned state before persistence', async () => {
    const scenario = await state.scenario();
    const line = { menu_item_id: scenario.menuItem.id, quantity: 1 };
    for (const input of [
      { items: [] },
      { items: Array.from({ length: 101 }, () => line) },
      { request_id: 'not-a-uuid' },
      { request_id: '664f1a2b-3c4d-15e6-a7a8-b90011223344' },
      { order_type: 'dine_in' },
      { order_type: 'takeaway', table_id: scenario.table.id },
      { order_type: 'takeaway', table_id: null },
      { order_type: 'delivery' },
      { items: [{ ...line, quantity: 0 }] },
      { items: [{ ...line, quantity: 100 }] },
      { items: [{ ...line, quantity: 1.1 }] },
      { items: [{ ...line, unit_price: 1 }] },
      { items: [{ ...line, menu_item_id: 'bad' }] },
      { items: [{ ...line, notes: '😀'.repeat(2001) }] },
      { notes: '😀'.repeat(2001) },
      { customer_name: '😀'.repeat(121) },
      { source: 'qr' },
      { status: 'completed' },
      { total_amount: 1 },
      { created_by_user_id: scenario.owner.id.toHexString() },
    ])
      expect((await state.pos(scenario, input)).status).toBe(400);
    for (const input of [
      { restaurant_id: scenario.restaurantId },
      { table_id: scenario.table.id },
      { customer_name: 'Injected' },
      { order_type: 'takeaway' },
      { qr_code: 'bad' },
    ])
      expect((await state.qr(scenario, input)).status).toBe(400);
    expect(
      await state.db
        .collection('orders')
        .countDocuments({ restaurant_id: new Types.ObjectId(scenario.restaurantId) }),
    ).toBe(0);
  });

  it('accepts 100 lines, quantity99 and Unicode boundaries, preserves row order and rejects more than1000 persisted lines', async () => {
    const scenario = await state.scenario();
    const items = Array.from({ length: 100 }, (_, index) => ({
      menu_item_id: scenario.menuItem.id,
      quantity: 99,
      notes: `${index}`.padEnd(2000, 'x'),
    }));
    items[0] = { menu_item_id: scenario.menuItem.id, quantity: 99, notes: '😀'.repeat(2000) };
    const created = await state.pos(scenario, {
      items,
      notes: '😀'.repeat(2000),
      customer_name: '😀'.repeat(120),
      customer_phone: '1'.repeat(30),
    });
    expect(created.status).toBe(201);
    const order = record(created.data.order);
    expect(orderItems(order)).toHaveLength(100);
    expect(orderItems(order).map((value) => value.notes)).toEqual(
      items.map((value) => value.notes),
    );
    expect(order.total_amount).toBe(99_000_000);
    const stored = await state.db
      .collection('orders')
      .findOne({ _id: new Types.ObjectId(string(order.id)) });
    if (!stored || !Array.isArray(stored.items)) throw new Error('Expected persisted order items.');
    const storedItems: unknown[] = stored.items;
    const fixtureItems = Array.from({ length: 1000 }, () => ({
      ...record(storedItems[0]),
      _id: new Types.ObjectId(),
      quantity: 1,
      total_price: 10_000,
    }));
    await state.db
      .collection('orders')
      .updateOne(
        { _id: stored._id },
        { $set: { items: fixtureItems, subtotal: 10_000_000, total_amount: 10_000_000 } },
      );
    const added = await state.request(
      `/restaurants/${scenario.restaurantId}/orders/${string(order.id)}/items`,
      { expected_version: 0, items: [{ menu_item_id: scenario.menuItem.id, quantity: 1 }] },
      { token: scenario.owner.token },
    );
    expect(added.status).toBe(409);
    expect(orderItems(await state.getOrder(scenario, string(order.id)))).toHaveLength(1000);
  });

  it('validates version, nullable PATCH, cancellation reasons, progress and discount branches strictly', async () => {
    const scenario = await state.scenario();
    const order = record((await state.pos(scenario)).data.order);
    const path = `/restaurants/${scenario.restaurantId}/orders/${string(order.id)}`;
    const itemPath = `${path}/items/${string(orderItems(order)[0].id)}`;
    for (const body of [
      {},
      { expected_version: 0 },
      { expected_version: -1, notes: 'x' },
      { expected_version: 0.1, notes: 'x' },
      { expected_version: Number.MAX_SAFE_INTEGER + 1, notes: 'x' },
      { expected_version: 0, quantity: null },
      { expected_version: 0, unit_price: 1 },
      { expected_version: 0, notes: '😀'.repeat(2001) },
    ])
      expect(
        (await state.request(itemPath, body, { method: 'PATCH', token: scenario.owner.token }))
          .status,
      ).toBe(400);
    for (const body of [
      { expected_version: 0 },
      { expected_version: 0, cancel_reason: '' },
      { expected_version: 0, cancel_reason: '😀'.repeat(501) },
      { expected_version: 0, cancel_reason: null },
    ])
      expect(
        (
          await state.request(`${path}/cancel`, body, {
            method: 'PATCH',
            token: scenario.owner.token,
          })
        ).status,
      ).toBe(400);
    for (const body of [
      { type: 'none', value: 1 },
      { type: 'fixed', value: 1.5 },
      { type: 'fixed', value: -1 },
      { type: 'percent', value: 1 },
      { type: 'percent', value: 0.0000001 },
      { type: 'percent', value: 0.1, unexpected: 1 },
    ])
      expect(
        (
          await state.request(
            `${path}/discount`,
            { expected_version: 0, reason: 'Test', ...body },
            { method: 'PATCH', token: scenario.owner.token },
          )
        ).status,
      ).toBe(400);
    expect(
      (
        await state.request(
          `${itemPath}/status`,
          { expected_version: 0, status: 'cancelled' },
          { method: 'PATCH', token: scenario.owner.token },
        )
      ).status,
    ).toBe(400);
    expect(await state.getOrder(scenario, string(order.id))).toEqual(order);
  });

  it('enforces current Staff consent, tenant child scope and no Admin bypass across query and mutations', async () => {
    const scenario = await state.scenario();
    const other = await state.scenario();
    const staff = await state.fixture();
    const invited = await state.fixture();
    const admin = await state.fixture({ systemRole: 'admin' });
    await state.staff(scenario.owner, scenario.restaurantId, staff);
    await state.request(
      `/restaurants/${scenario.restaurantId}/staff`,
      { email: invited.email },
      { token: scenario.owner.token },
    );
    const ownOrder = record((await state.pos(scenario, {}, staff)).data.order);
    expect(ownOrder.created_by_user_id).toBe(staff.id.toHexString());
    const foreignOrder = record((await state.pos(other)).data.order);
    const path = `/restaurants/${scenario.restaurantId}/orders/${string(ownOrder.id)}`;
    expect((await state.request(path, undefined, { token: staff.token })).status).toBe(200);
    for (const actor of [other.owner, invited, admin]) {
      expect((await state.request(path, undefined, { token: actor.token })).status).toBe(404);
      expect((await state.pos(scenario, {}, actor)).status).toBe(404);
    }
    expect(
      (
        await state.request(
          `/restaurants/${other.restaurantId}/orders/${string(ownOrder.id)}`,
          undefined,
          { token: other.owner.token },
        )
      ).status,
    ).toBe(404);
    const ownItem = orderItems(ownOrder)[0];
    const foreignItem = orderItems(foreignOrder)[0];
    expect(
      (
        await state.request(
          `${path}/items/${string(foreignItem.id)}`,
          { expected_version: 0, notes: 'Cross-parent' },
          { method: 'PATCH', token: staff.token },
        )
      ).status,
    ).toBe(404);
    expect(
      (await state.pos(scenario, { items: [{ menu_item_id: other.menuItem.id, quantity: 1 }] }))
        .status,
    ).toBe(404);
    expect(
      (await state.pos(scenario, { order_type: 'dine_in', table_id: other.table.id })).status,
    ).toBe(404);
    await state.db
      .collection('staff')
      .updateOne(
        { restaurant_id: new Types.ObjectId(scenario.restaurantId), user_id: staff.id },
        { $set: { status: 'inactive' } },
      );
    expect(
      (
        await state.request(
          `${path}/items/${string(ownItem.id)}`,
          { expected_version: 0, notes: 'After deactivate' },
          { method: 'PATCH', token: staff.token },
        )
      ).status,
    ).toBe(404);
    expect((await state.request(`/public/orders/${string(ownOrder.id)}`)).status).toBe(404);
  });

  it('lists by scoped filters and HCM date with stable pagination and rejects unknown queries on every operation', async () => {
    const scenario = await state.scenario();
    const firstKey = randomUUID();
    const first = record((await state.pos(scenario, { request_id: firstKey })).data.order);
    const second = record(
      (await state.pos(scenario, { order_type: 'dine_in', table_id: scenario.table.id })).data
        .order,
    );
    const firstId = new Types.ObjectId(string(first.id));
    const secondId = new Types.ObjectId(string(second.id));
    await state.db
      .collection('orders')
      .updateOne({ _id: firstId }, { $set: { created_at: new Date('2026-12-10T16:59:59.999Z') } });
    await state.db
      .collection('orders')
      .updateOne({ _id: secondId }, { $set: { created_at: new Date('2026-12-10T17:00:00.000Z') } });
    const listPath = `/restaurants/${scenario.restaurantId}/orders`;
    const listed = await state.request(
      `${listPath}?date=2026-12-11&status=confirmed&order_type=dine_in&table_id=${string(scenario.table.id)}&limit=1`,
      undefined,
      { token: scenario.owner.token },
    );
    expect(listed.status).toBe(200);
    expect(rows(listed.data).map((value) => value.id)).toEqual([second.id]);
    expect(listed.data.pagination).toMatchObject({ page: 1, limit: 1, total: 1 });
    const recovered = await state.request(`${listPath}?request_id=${firstKey}`, undefined, {
      token: scenario.owner.token,
    });
    expect(rows(recovered.data).map((value) => value.id)).toEqual([first.id]);
    const page = await state.request(`${listPath}?limit=1&page=2`, undefined, {
      token: scenario.owner.token,
    });
    expect(rows(page.data).map((value) => value.id)).toEqual([first.id]);
    for (const query of [
      'date=2026-02-30',
      'date=2026-2-01',
      'cancelled_date=2026-02-30',
      'cancelled_date=2026-2-01',
      'cancelled_date=2026-12-10&cancelled_date=2026-12-11',
      'table_id=bad',
      'request_id=bad',
      'source=pos',
      'status=ready',
      'page=0',
      'limit=101',
    ])
      expect(
        (await state.request(`${listPath}?${query}`, undefined, { token: scenario.owner.token }))
          .status,
      ).toBe(400);
    const path = `${listPath}/${string(first.id)}`;
    const itemPath = `${path}/items/${string(orderItems(first)[0].id)}`;
    for (const [route, method, body] of [
      [path, 'GET', undefined],
      [
        listPath,
        'POST',
        {
          request_id: randomUUID(),
          order_type: 'takeaway',
          items: [{ menu_item_id: scenario.menuItem.id, quantity: 1 }],
        },
      ],
      [`${path}/status`, 'PATCH', { expected_version: 0, status: 'confirmed' }],
      [`${path}/cancel`, 'PATCH', { expected_version: 0, cancel_reason: 'Nope' }],
      [
        `${path}/items`,
        'POST',
        { expected_version: 0, items: [{ menu_item_id: scenario.menuItem.id, quantity: 1 }] },
      ],
      [itemPath, 'PATCH', { expected_version: 0, notes: 'Nope' }],
      [itemPath, 'DELETE', { expected_version: 0, cancel_reason: 'Nope' }],
      [`${itemPath}/status`, 'PATCH', { expected_version: 0, status: 'preparing' }],
      [
        `${path}/discount`,
        'PATCH',
        { expected_version: 0, type: 'none', value: 0, reason: 'Nope' },
      ],
    ] as const)
      expect(
        (await state.request(`${route}?unknown=1`, body, { method, token: scenario.owner.token }))
          .status,
      ).toBe(400);
    expect(
      (
        await state.request('/public/orders?unknown=1', {
          request_id: randomUUID(),
          qr_code: scenario.table.qr_code,
          items: [{ menu_item_id: scenario.menuItem.id, quantity: 1 }],
        })
      ).status,
    ).toBe(400);
  });
});
