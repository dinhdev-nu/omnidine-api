import { randomUUID } from 'node:crypto';
import { Types } from 'mongoose';
import { MongoTransactionService } from 'src/infrastructure/mongo/mongo-transaction.service';
import { RestaurantRepository } from 'src/modules/restaurants/persistence/restaurant.repository';
import { TableRepository } from 'src/modules/tables/persistence/table.repository';
import { record, string } from '../../helpers/auth-test-app';
import { catalogTestApp, rows } from '../../helpers/catalog-test-app';
import type { CatalogTestApp } from '../../helpers/catalog-test-app';
import { gate } from '../../helpers/tenant-test-app';
import type { TenantActor } from '../../helpers/tenant-test-app';

describe('Tables, QR context and scoped active orders through real HTTP and Mongo', () => {
  let state: CatalogTestApp;
  beforeAll(async () => {
    state = await catalogTestApp();
  }, 30_000);
  beforeEach(async () => {
    await state.clearIpQuotas();
  });
  afterEach(() => jest.restoreAllMocks());
  afterAll(async () => {
    if (state) await state.close();
  });

  async function occupy(
    owner: TenantActor,
    restaurantId: string,
    table: Record<string, unknown>,
  ): Promise<Types.ObjectId> {
    const orderId = new Types.ObjectId();
    await state.app.get(MongoTransactionService).run(async (session) => {
      if (
        !(await state.app
          .get(RestaurantRepository)
          .touchActive(new Types.ObjectId(restaurantId), session))
      )
        throw new Error('Expected an active restaurant.');
      if (
        !(await state.app
          .get(TableRepository)
          .claimAvailableTable(
            new Types.ObjectId(string(table.id)),
            new Types.ObjectId(restaurantId),
            orderId,
            session,
          ))
      )
        throw new Error('Expected an available table.');
      await state.openOrder(restaurantId, owner.id, { id: orderId, table }, session);
    });
    return orderId;
  }

  async function published(
    owner: TenantActor,
  ): Promise<{ restaurant: Record<string, unknown>; id: string }> {
    const restaurant = await state.restaurant(owner);
    const id = string(restaurant.id);
    const category = await state.category(owner, id);
    await state.item(owner, id, string(category.id));
    for (const [suffix, body] of [
      ['publish', { is_published: true }],
      ['online-orders', { accepts_orders: true }],
    ] as const)
      expect(
        (
          await state.request(`/restaurants/${id}/${suffix}`, body, {
            method: 'PATCH',
            token: owner.token,
          })
        ).status,
      ).toBe(200);
    return { restaurant, id };
  }

  it('creates available tables with server UUIDs and enforces unique table numbers only within each tenant', async () => {
    const owner = await state.fixture();
    const firstId = string((await state.restaurant(owner)).id);
    const secondId = string((await state.restaurant(owner)).id);
    const path = `/restaurants/${firstId}/tables`;
    const results = await Promise.all(
      [1, 2].map(() =>
        state.request(path, { table_number: 'T1', capacity: 4 }, { token: owner.token }),
      ),
    );
    expect(results.map((result) => result.status).sort()).toEqual([201, 409]);
    const created = results.find((result) => result.status === 201);
    if (!created) throw new Error('Expected one created table.');
    expect(created.data).toMatchObject({
      restaurant_id: firstId,
      table_number: 'T1',
      name: null,
      notes: null,
      capacity: 4,
      is_active: true,
      status: 'available',
      active_order_id: null,
    });
    expect(created.data.qr_code).toMatch(
      /^[a-f\d]{8}-[a-f\d]{4}-4[a-f\d]{3}-[89ab][a-f\d]{3}-[a-f\d]{12}$/u,
    );
    const anotherTenant = await state.table(owner, secondId, { table_number: 'T1' });
    expect(anotherTenant.qr_code).not.toBe(created.data.qr_code);
    const listed = await state.request(`${path}?limit=1`, undefined, { token: owner.token });
    expect(listed.status).toBe(200);
    expect(rows(listed.data).map((value) => value.id)).toEqual([created.data.id]);
    expect(listed.data.pagination).toMatchObject({ total: 1, limit: 1, total_pages: 1 });
    const indexes = await state.db.collection('tables').indexes();
    expect(indexes).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ key: { restaurant_id: 1, table_number: 1 }, unique: true }),
        expect.objectContaining({ key: { qr_code: 1 }, unique: true }),
      ]),
    );
  });

  it('patches table metadata atomically without changing occupied state, QR or historical Order snapshots', async () => {
    const owner = await state.fixture();
    const restaurantId = string((await state.restaurant(owner)).id);
    const table = await state.table(owner, restaurantId, {
      table_number: 'Original',
      name: 'Old name',
      notes: 'Old note',
    });
    const orderId = await occupy(owner, restaurantId, table);
    const path = `/restaurants/${restaurantId}/tables/${string(table.id)}`;
    const patched = await state.request(
      path,
      { table_number: 'Changed', name: '😀'.repeat(100), capacity: 100, notes: null },
      { method: 'PATCH', token: owner.token },
    );
    expect(patched.status).toBe(200);
    expect(patched.data).toMatchObject({
      table_number: 'Changed',
      capacity: 100,
      notes: null,
      status: 'occupied',
      active_order_id: orderId.toHexString(),
      qr_code: table.qr_code,
    });
    expect(
      (await state.request(path, { name: null }, { method: 'PATCH', token: owner.token })).data,
    ).toMatchObject({ name: null, capacity: 100, table_number: 'Changed' });
    const stable = (await state.request(path, undefined, { token: owner.token })).data;
    for (const input of [
      {},
      { table_number: null },
      { capacity: 0 },
      { capacity: 101 },
      { capacity: '4' },
      { name: '😀'.repeat(101) },
      { status: 'available' },
      { active_order_id: null },
      { qr_code: randomUUID() },
      { is_active: false },
      { restaurant_id: restaurantId },
    ])
      expect(
        (await state.request(path, input, { method: 'PATCH', token: owner.token })).status,
      ).toBe(400);
    expect((await state.request(path, undefined, { token: owner.token })).data).toEqual(stable);
    const snapshot = await state.db.collection('orders').findOne({ _id: orderId });
    expect(snapshot).toMatchObject({
      table_id: new Types.ObjectId(string(table.id)),
      table_snapshot: { table_number: 'Original', name: 'Old name' },
    });
    for (const query of [
      'unknown=1',
      'is_active=yes',
      'is_active=1',
      'status=reserved',
      'limit=101',
      'page=0',
    ])
      expect(
        (
          await state.request(`/restaurants/${restaurantId}/tables?${query}`, undefined, {
            token: owner.token,
          })
        ).status,
      ).toBe(400);
    expect(
      (await state.request(`${path}?unknown=1`, undefined, { token: owner.token })).status,
    ).toBe(400);
    expect(
      (
        await state.request(
          `/restaurants/${restaurantId}/tables`,
          { table_number: 'Injected', capacity: 4, status: 'occupied' },
          { token: owner.token },
        )
      ).status,
    ).toBe(400);
    expect(
      (await state.request(path, undefined, { method: 'DELETE', token: owner.token })).status,
    ).toBe(404);
  });

  it('allows accepted Staff reads but denies Owner-only actions, foreign children and unrelated Admin access', async () => {
    const owner = await state.fixture();
    const otherOwner = await state.fixture();
    const staff = await state.fixture();
    const admin = await state.fixture({ systemRole: 'admin' });
    const restaurantId = string((await state.restaurant(owner)).id);
    const foreignId = string((await state.restaurant(otherOwner)).id);
    const table = await state.table(owner, restaurantId);
    const path = `/restaurants/${restaurantId}/tables/${string(table.id)}`;
    await state.staff(owner, restaurantId, staff);
    for (const url of [`/restaurants/${restaurantId}/tables`, path, `${path}/active-order`])
      expect((await state.request(url, undefined, { token: staff.token })).status).toBe(200);
    for (const operation of [
      {
        path: `/restaurants/${restaurantId}/tables`,
        body: { table_number: 'Denied', capacity: 4 },
        method: 'POST',
      },
      { path, body: { name: 'Denied' }, method: 'PATCH' },
      { path: `${path}/toggle`, body: { is_active: false }, method: 'PATCH' },
      { path: `${path}/qr`, body: { expected_qr_code: table.qr_code }, method: 'POST' },
    ])
      expect(
        (
          await state.request(operation.path, operation.body, {
            method: operation.method,
            token: staff.token,
          })
        ).status,
      ).toBe(403);
    for (const actor of [otherOwner, admin])
      expect((await state.request(path, undefined, { token: actor.token })).status).toBe(404);
    expect(
      (
        await state.request(`/restaurants/${foreignId}/tables/${string(table.id)}`, undefined, {
          token: otherOwner.token,
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await state.request(`/restaurants/${restaurantId}/tables/bad-id`, undefined, {
          token: owner.token,
        })
      ).status,
    ).toBe(400);
    expect((await state.request(path, undefined, { token: owner.token })).data).toEqual(table);
  });

  it('sets active state idempotently only while the table is available and keeps occupied tables linked', async () => {
    const owner = await state.fixture();
    const restaurantId = string((await state.restaurant(owner)).id);
    const table = await state.table(owner, restaurantId);
    const id = new Types.ObjectId(string(table.id));
    const path = `/restaurants/${restaurantId}/tables/${id.toHexString()}`;
    for (const value of [false, false, true, true]) {
      const result = await state.request(
        `${path}/toggle`,
        { is_active: value },
        { method: 'PATCH', token: owner.token },
      );
      expect(result.status).toBe(200);
      expect(result.data).toMatchObject({
        is_active: value,
        status: 'available',
        active_order_id: null,
        qr_code: table.qr_code,
      });
    }
    const orderId = await occupy(owner, restaurantId, table);
    for (const value of [false, true]) {
      const result = await state.request(
        `${path}/toggle`,
        { is_active: value },
        { method: 'PATCH', token: owner.token },
      );
      expect(result.status).toBe(409);
      expect(result.body.details).toEqual({ reason: 'TABLE_BUSY' });
    }
    const current = await state.request(path, undefined, { token: owner.token });
    expect(current.data).toMatchObject({
      is_active: true,
      status: 'occupied',
      active_order_id: orderId.toHexString(),
    });
    expect(await state.db.collection('tables').countDocuments({ _id: id })).toBe(1);
    expect(
      (
        await state.request(
          `${path}/toggle`,
          { is_active: false, status: 'available' },
          { method: 'PATCH', token: owner.token },
        )
      ).status,
    ).toBe(400);
  });

  it('rotates QR with CAS, invalidates old tokens and preserves the occupied Order pointer', async () => {
    const owner = await state.fixture();
    const { id } = await published(owner);
    const table = await state.table(owner, id);
    const path = `/restaurants/${id}/tables/${string(table.id)}`;
    const oldQr = string(table.qr_code);
    expect((await state.request(`/public/tables/${oldQr.toUpperCase()}`)).status).toBe(200);
    const results = await Promise.all(
      [1, 2].map(() =>
        state.request(`${path}/qr`, { expected_qr_code: oldQr }, { token: owner.token }),
      ),
    );
    expect(results.map((result) => result.status).sort()).toEqual([200, 409]);
    const winner = results.find((result) => result.status === 200);
    if (!winner) throw new Error('Expected a winning QR rotation.');
    const newQr = string(winner.data.qr_code);
    expect(newQr).not.toBe(oldQr);
    expect((await state.request(`/public/tables/${oldQr}`)).status).toBe(404);
    expect((await state.request(`/public/tables/${newQr}`)).status).toBe(200);
    const orderId = await occupy(owner, id, table);
    const rotatedOccupied = await state.request(
      `${path}/qr`,
      { expected_qr_code: newQr },
      { token: owner.token },
    );
    expect(rotatedOccupied.status).toBe(200);
    expect(rotatedOccupied.data).toMatchObject({
      status: 'occupied',
      active_order_id: orderId.toHexString(),
    });
    expect((await state.request(`/public/tables/${newQr}`)).status).toBe(404);
    expect(
      (await state.request(`/public/tables/${string(rotatedOccupied.data.qr_code)}`)).data.ordering,
    ).toEqual({ can_order: false, reason: 'table_busy' });
    for (const input of [
      {},
      { expected_qr_code: 'bad' },
      { expected_qr_code: randomUUID(), qr_code: randomUUID() },
    ])
      expect((await state.request(`${path}/qr`, input, { token: owner.token })).status).toBe(400);
    expect((await state.request(`/public/tables/not-a-uuid`)).status).toBe(400);
  });

  it('redacts QR tokens from successful and rejected HTTP logs while preserving request diagnostics', async () => {
    const owner = await state.fixture();
    const { id } = await published(owner);
    const table = await state.table(owner, id);
    const qr = string(table.qr_code);
    const unknownQr = randomUUID();
    const invalidQr = 'invalid-qr-token';
    const querySecret = 'private-query-value';
    const output: string[] = [];
    const writer = jest.spyOn(process.stdout, 'write').mockImplementation((chunk: unknown) => {
      if (typeof chunk === 'string') output.push(chunk);
      return true;
    });
    try {
      for (const attempt of [
        { path: `/public/tables/${qr}`, status: 200 },
        { path: `/public/tables/${unknownQr}`, status: 404 },
        { path: `/public/tables/${invalidQr}`, status: 400 },
        { path: `/public/tables/${qr}?extra=${querySecret}`, status: 400 },
        { path: `/public/tables/${qr}`, status: 503 },
      ]) {
        if (attempt.status === 503)
          jest
            .spyOn(state.app.get(TableRepository), 'findByQr')
            .mockRejectedValueOnce(new Error('QR lookup is unavailable.'));
        const firstChunk = output.length;
        const result = await state.request(attempt.path);
        expect(result.status).toBe(attempt.status);
        if (attempt.status !== 200) expect(result.body.path).toBe(attempt.path.split('?')[0]);
        const correlationId = string(result.body.correlationId);
        const events = output
          .slice(firstChunk)
          .join('')
          .trim()
          .split('\n')
          .map((line) => {
            const parsed: unknown = JSON.parse(line);
            return record(parsed);
          })
          .filter((event) => event.correlationId === correlationId);
        expect(events.map((event) => event.message)).toContain(
          attempt.status >= 500
            ? 'HTTP request failed'
            : attempt.status === 200
              ? 'HTTP request completed'
              : 'HTTP request rejected',
        );
        for (const event of events) {
          const metadata = record(event.metadata);
          expect(metadata).toMatchObject({
            correlationId,
            method: 'GET',
            path: '/public/tables/:qrCode',
            statusCode: attempt.status,
          });
          expect(typeof metadata.durationMs).toBe('number');
          expect(metadata.durationMs).toBeGreaterThanOrEqual(0);
        }
      }
      for (const value of [qr, unknownQr, invalidQr, querySecret])
        expect(output.join('')).not.toContain(value);
    } finally {
      writer.mockRestore();
    }
  });

  it('returns only public scan context and computes table-level receiving from current state', async () => {
    const owner = await state.fixture();
    const { restaurant, id } = await published(owner);
    const table = await state.table(owner, id, { notes: 'Private table notes' });
    const path = `/public/tables/${string(table.qr_code)}`;
    const available = await state.request(path);
    expect(available.status).toBe(200);
    expect(Object.keys(available.data).sort()).toEqual(['ordering', 'restaurant', 'table']);
    expect(Object.keys(record(available.data.table)).sort()).toEqual([
      'id',
      'name',
      'table_number',
    ]);
    expect(available.data.ordering).toEqual({ can_order: true, reason: null });
    expect(record(available.data.restaurant).ordering).toEqual({ can_order: true, reason: null });
    await state.request(
      `/restaurants/${id}/online-orders`,
      { accepts_orders: false },
      { method: 'PATCH', token: owner.token },
    );
    expect((await state.request(path)).data.ordering).toEqual({
      can_order: false,
      reason: 'owner_closed',
    });
    await state.request(
      `/restaurants/${id}/online-orders`,
      { accepts_orders: true },
      { method: 'PATCH', token: owner.token },
    );
    await state.db
      .collection('restaurants')
      .updateOne({ _id: new Types.ObjectId(id) }, { $set: { platform_status: 'suspended' } });
    expect((await state.request(path)).data.ordering).toEqual({
      can_order: false,
      reason: 'suspended',
    });
    await state.db
      .collection('restaurants')
      .updateOne({ _id: new Types.ObjectId(id) }, { $set: { platform_status: 'active' } });
    await state.request(
      `/restaurants/${id}/tables/${string(table.id)}/toggle`,
      { is_active: false },
      { method: 'PATCH', token: owner.token },
    );
    expect((await state.request(path)).data.ordering).toEqual({
      can_order: false,
      reason: 'table_inactive',
    });
    await state.request(
      `/restaurants/${id}/tables/${string(table.id)}/toggle`,
      { is_active: true },
      { method: 'PATCH', token: owner.token },
    );
    await state.db
      .collection('menu_items')
      .updateMany({ restaurant_id: new Types.ObjectId(id) }, { $set: { is_available: false } });
    expect((await state.request(path)).data.ordering).toEqual({
      can_order: false,
      reason: 'no_saleable_items',
    });
    await state.db
      .collection('menu_items')
      .updateMany({ restaurant_id: new Types.ObjectId(id) }, { $set: { is_available: true } });
    const orderId = await occupy(owner, id, table);
    const busy = await state.request(path);
    expect(busy.data.ordering).toEqual({ can_order: false, reason: 'table_busy' });
    for (const privateValue of [
      orderId.toHexString(),
      'Private Customer',
      'Private Phone',
      'Private Order Note',
      'Private table notes',
      owner.id.toHexString(),
    ])
      expect(JSON.stringify(busy.body)).not.toContain(privateValue);
    expect((await state.request(`${path}?unexpected=1`)).status).toBe(400);
    await state.request(
      `/restaurants/${id}/publish`,
      { is_published: false },
      { method: 'PATCH', token: owner.token },
    );
    expect((await state.request(path)).status).toBe(404);
    expect((await state.request(`/public/restaurants/${string(restaurant.slug)}`)).status).toBe(
      404,
    );
  });

  it('reads only the open Order matching the exact restaurant, table and current pointer', async () => {
    const owner = await state.fixture();
    const restaurantId = string((await state.restaurant(owner)).id);
    const otherId = string((await state.restaurant(owner)).id);
    const table = await state.table(owner, restaurantId);
    const secondTable = await state.table(owner, restaurantId);
    const foreignTable = await state.table(owner, otherId);
    const path = `/restaurants/${restaurantId}/tables/${string(table.id)}/active-order`;
    expect((await state.request(path, undefined, { token: owner.token })).data).toEqual({
      order: null,
    });
    const ownOrder = await occupy(owner, restaurantId, table);
    const matched = await state.request(path, undefined, { token: owner.token });
    expect(matched.status).toBe(200);
    expect(record(matched.data.order)).toMatchObject({
      id: ownOrder.toHexString(),
      restaurant_id: restaurantId,
      table_id: table.id,
      status: 'confirmed',
      currency: 'VND',
      version: 0,
      total_amount: 10_000,
    });
    expect(record(matched.data.order)).not.toHaveProperty('request_fingerprint');
    const foreignOrder = await occupy(owner, otherId, foreignTable);
    const wrongTableOrder = await occupy(owner, restaurantId, secondTable);
    for (const pointer of [foreignOrder, wrongTableOrder, new Types.ObjectId()]) {
      await state.db
        .collection('tables')
        .updateOne(
          { _id: new Types.ObjectId(string(table.id)) },
          { $set: { active_order_id: pointer } },
        );
      const response = await state.request(path, undefined, { token: owner.token });
      expect(response.status).toBe(409);
      expect(response.body.details).toEqual({ reason: 'TABLE_ORDER_MISMATCH' });
      expect(JSON.stringify(response.body)).not.toContain(pointer.toHexString());
    }
    await state.db
      .collection('tables')
      .updateOne(
        { _id: new Types.ObjectId(string(table.id)) },
        { $set: { active_order_id: ownOrder } },
      );
    await state.db
      .collection('orders')
      .updateOne({ _id: ownOrder }, { $set: { status: 'cancelled' } });
    expect((await state.request(path, undefined, { token: owner.token })).status).toBe(409);
  });

  it('permits only one real transaction to claim a table and rolls back a failed claim-and-insert', async () => {
    const owner = await state.fixture();
    const restaurantId = string((await state.restaurant(owner)).id);
    const id = new Types.ObjectId(restaurantId);
    const table = await state.table(owner, restaurantId);
    const repository = state.app.get(TableRepository);
    const transaction = state.app.get(MongoTransactionService);
    const results = await Promise.all(
      [1, 2].map(async () => {
        const orderId = new Types.ObjectId();
        return transaction.run(async (session) => {
          if (!(await state.app.get(RestaurantRepository).touchActive(id, session))) return false;
          if (
            !(await repository.claimAvailableTable(
              new Types.ObjectId(string(table.id)),
              id,
              orderId,
              session,
            ))
          )
            return false;
          await state.openOrder(restaurantId, owner.id, { id: orderId, table }, session);
          return true;
        });
      }),
    );
    expect(results.sort()).toEqual([false, true]);
    expect(await state.db.collection('orders').countDocuments({ restaurant_id: id })).toBe(1);
    const available = await state.table(owner, restaurantId);
    const duplicateOrderId = await state.openOrder(restaurantId, owner.id);
    await expect(
      transaction.run(async (session) => {
        if (
          !(await repository.claimAvailableTable(
            new Types.ObjectId(string(available.id)),
            id,
            duplicateOrderId,
            session,
          ))
        )
          throw new Error('Expected an available table.');
        await state.openOrder(
          restaurantId,
          owner.id,
          { id: duplicateOrderId, table: available },
          session,
        );
      }),
    ).rejects.toThrow();
    expect(
      (
        await state.request(
          `/restaurants/${restaurantId}/tables/${string(available.id)}`,
          undefined,
          { token: owner.token },
        )
      ).data,
    ).toMatchObject({ status: 'available', active_order_id: null, is_active: true });
  });

  it('rejects a disable after another transaction has claimed and inserted its Order', async () => {
    const owner = await state.fixture();
    const restaurantId = string((await state.restaurant(owner)).id);
    const table = await state.table(owner, restaurantId);
    const repository = state.app.get(RestaurantRepository);
    const original = repository.touchActive.bind(repository);
    const barrier = gate();
    let blocked = false;
    jest.spyOn(repository, 'touchActive').mockImplementation(async (...args) => {
      if (!blocked && args[0].toHexString() === restaurantId) {
        blocked = true;
        barrier.arrive();
        await barrier.wait;
      }
      return original(...args);
    });
    const toggling = state.request(
      `/restaurants/${restaurantId}/tables/${string(table.id)}/toggle`,
      { is_active: false },
      { method: 'PATCH', token: owner.token },
    );
    let orderId: Types.ObjectId;
    try {
      await barrier.reached;
      orderId = await occupy(owner, restaurantId, table);
    } finally {
      barrier.release();
    }
    const disabled = await toggling;
    expect(disabled.status).toBe(409);
    expect(disabled.body.details).toEqual({ reason: 'TABLE_BUSY' });
    expect(
      (
        await state.request(`/restaurants/${restaurantId}/tables/${string(table.id)}`, undefined, {
          token: owner.token,
        })
      ).data,
    ).toMatchObject({
      is_active: true,
      status: 'occupied',
      active_order_id: orderId.toHexString(),
    });
  }, 20_000);

  it('prevents a stale transaction from claiming a table after a disable has committed', async () => {
    const owner = await state.fixture();
    const restaurantId = string((await state.restaurant(owner)).id);
    const id = new Types.ObjectId(restaurantId);
    const table = await state.table(owner, restaurantId);
    const tableId = new Types.ObjectId(string(table.id));
    const repository = state.app.get(RestaurantRepository);
    const original = repository.touchActive.bind(repository);
    const barrier = gate();
    let blocked = false;
    jest.spyOn(repository, 'touchActive').mockImplementation(async (...args) => {
      if (!blocked && args[0].equals(id)) {
        blocked = true;
        barrier.arrive();
        await barrier.wait;
      }
      return original(...args);
    });
    const claiming = state.app.get(MongoTransactionService).run(async (session) => {
      await state.db.collection('tables').findOne({ _id: tableId }, { session });
      if (!(await repository.touchActive(id, session))) return false;
      const orderId = new Types.ObjectId();
      if (
        !(await state.app.get(TableRepository).claimAvailableTable(tableId, id, orderId, session))
      )
        return false;
      await state.openOrder(restaurantId, owner.id, { id: orderId, table }, session);
      return true;
    });
    try {
      await barrier.reached;
      expect(
        (
          await state.request(
            `/restaurants/${restaurantId}/tables/${tableId.toHexString()}/toggle`,
            { is_active: false },
            { method: 'PATCH', token: owner.token },
          )
        ).status,
      ).toBe(200);
    } finally {
      barrier.release();
    }
    expect(await claiming).toBe(false);
    expect(
      (
        await state.request(
          `/restaurants/${restaurantId}/tables/${tableId.toHexString()}`,
          undefined,
          { token: owner.token },
        )
      ).data,
    ).toMatchObject({ is_active: false, status: 'available', active_order_id: null });
    expect(await state.db.collection('orders').countDocuments({ restaurant_id: id })).toBe(0);
  }, 20_000);
});
