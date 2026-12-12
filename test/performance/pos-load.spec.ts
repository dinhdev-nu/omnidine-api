import { Types } from 'mongoose';
import { cpus, totalmem } from 'node:os';
import { performance } from 'node:perf_hooks';
import { setTimeout as delay } from 'node:timers/promises';
import { MenuItem } from 'src/modules/menu/persistence/menu-item.schema';
import { record, string } from '../helpers/auth-test-app';
import type { AuthHttpResult } from '../helpers/auth-test-app';
import { rows } from '../helpers/catalog-test-app';
import { orderItems, version } from '../helpers/order-test-app';
import { bankInput, cashInput, paymentTestApp } from '../helpers/payment-test-app';
import type { TenantActor } from '../helpers/tenant-test-app';

const SESSIONS = 10;
const ROUNDS = 6;
const POLL_MS = 5_000;
const CATALOG_SIZE = 101;

interface Station {
  actor: TenantActor;
  tableId: string;
}

// Drain every in-flight request before cleaning up a failed round.
async function parallel<T, R>(
  inputs: T[],
  task: (input: T, index: number) => Promise<R>,
): Promise<R[]> {
  const outcomes = await Promise.allSettled(inputs.map(task));
  return outcomes.map((outcome) => {
    if (outcome.status === 'rejected') throw outcome.reason;
    return outcome.value;
  });
}

function stats(samples: number[]): { count: number; p95Ms: number } {
  const sorted = samples.toSorted((a, b) => a - b);
  return { count: samples.length, p95Ms: Math.ceil(sorted[Math.ceil(0.95 * samples.length) - 1]) };
}

it('TC-OPS-05/06: operates ten concurrent POS sessions behind one IP', async () => {
  const state = await paymentTestApp();
  try {
    // Only clear previous suites' loopback windows. Keep the real quotas for the entire workload.
    await state.clearIpQuotas();
    const scenario = await state.scenario({ tax_rate: 0.08, service_charge_rate: 0.05 });
    const { owner, restaurantId } = scenario;
    const base = `/restaurants/${restaurantId}`;
    const stations: Station[] = [{ actor: owner, tableId: string(scenario.table.id) }];
    while (stations.length < SESSIONS) {
      const actor = await state.fixture();
      await state.staff(owner, restaurantId, actor);
      const table = await state.table(owner, restaurantId);
      stations.push({ actor, tableId: string(table.id) });
    }
    await parallel(stations, async ({ actor }) => {
      const result = await state.request(`${base}/staff`, undefined, { token: actor.token });
      expect(result.status).toBe(actor === owner ? 200 : 403);
    });

    const reads: number[] = [];
    const creations: number[] = [];
    const updates: number[] = [];
    const checkouts: number[] = [];
    async function measure(samples: number[], status: number, send: () => Promise<AuthHttpResult>) {
      const start = performance.now();
      const result = await send();
      samples.push(performance.now() - start);
      expect(result.status).toBe(status);
      return result.data;
    }

    // Exceed the normal page limit to exercise both unpaginated catalog responses.
    await state.db.model<MenuItem>(MenuItem.name).insertMany(
      Array.from({ length: CATALOG_SIZE - 1 }, (_, index) => ({
        restaurant_id: new Types.ObjectId(restaurantId),
        category_id: new Types.ObjectId(string(scenario.category.id)),
        name: `Món ${index + 1}`,
        base_price: 10_000,
        sort_order: index + 1,
      })),
    );
    const slug = string(scenario.restaurant.slug);
    async function catalog(path: string, privatePos: boolean) {
      const times: number[] = [];
      const sizes = await parallel(stations, async ({ actor }) => {
        const data = await measure(times, 200, () =>
          state.request(path, undefined, { token: privatePos ? actor.token : null }),
        );
        expect(data.items).toHaveLength(CATALOG_SIZE);
        if (privatePos) expect(data.tables).toHaveLength(SESSIONS);
        return Buffer.byteLength(JSON.stringify(data));
      });
      reads.push(...times);
      return { ...stats(times), maxDataBytes: Math.max(...sizes) };
    }
    const posInit = await catalog(`/restaurants/${slug}/pos/init`, true);
    const publicMenu = await catalog(`/public/restaurants/${slug}/menu`, false);

    let nextPoll = performance.now();
    async function poll(current: (Station & { order?: Record<string, unknown> })[]) {
      await delay(Math.max(0, nextPoll - performance.now()));
      nextPoll = performance.now() + POLL_MS;
      await parallel(current, async ({ actor, tableId, order }) => {
        const read = (path: string) =>
          measure(reads, 200, () => state.request(base + path, undefined, { token: actor.token }));
        const tables = await read('/tables');
        const confirmed = await read('/orders?status=confirmed');
        const pending = await read('/orders?status=pending');
        expect(tables.pagination).toMatchObject({ page: 1, limit: 20, total: SESSIONS });
        expect(rows(tables).find((table) => table.id === tableId)).toMatchObject({
          restaurant_id: restaurantId,
          status: order ? 'occupied' : 'available',
          active_order_id: order?.id ?? null,
        });
        expect(rows(confirmed)).toHaveLength(order ? SESSIONS : 0);
        if (order) expect(rows(confirmed).find((sale) => sale.id === order.id)).toEqual(order);
        expect(rows(pending)).toHaveLength(0);
      });
    }

    for (let round = 0; round < ROUNDS; round++) {
      await poll(stations);
      const served = await parallel(stations, async ({ actor, tableId }) => {
        const created = await measure(creations, 201, () =>
          state.pos(scenario, { order_type: 'dine_in', table_id: tableId }, actor),
        );
        let order = record(created.order);
        expect(order).toMatchObject({
          table_id: tableId,
          created_by_user_id: actor.id.toHexString(),
          total_amount: 11_300,
          payment_status: 'unpaid',
        });
        const item = orderItems(order)[0];
        const path = `${base}/orders/${string(order.id)}/items/${string(item.id)}/status`;
        for (const status of ['preparing', 'ready', 'served']) {
          const body = { expected_version: version(order), status };
          order = await measure(updates, 200, () =>
            state.request(path, body, { method: 'PATCH', token: actor.token }),
          );
          expect(orderItems(order)[0].status).toBe(status);
        }
        return { actor, tableId, order };
      });
      await poll(served);
      await parallel(served, async ({ actor, tableId, order }, index) => {
        const cash = (index + round) % 2 === 0;
        const body = cash ? cashInput(order) : bankInput(order);
        const paid = await measure(checkouts, 201, () =>
          state.checkout(scenario, order, body, actor),
        );
        expect(paid.payment).toMatchObject({
          order_id: order.id,
          amount: 11_300,
          change_amount: cash ? 10_000 : 0,
          method: body.method,
          processed_by_user_id: actor.id.toHexString(),
          receipt: { total_amount: 11_300, processed_by: { user_id: actor.id.toHexString() } },
        });
        expect(paid.order).toMatchObject({
          id: order.id,
          payment_id: record(paid.payment).id,
          payment_status: 'paid',
          status: 'completed',
        });
        expect(paid.table).toMatchObject({
          id: tableId,
          status: 'available',
          active_order_id: null,
        });
      });
    }

    const scope = { restaurant_id: new Types.ObjectId(restaurantId) };
    const sales = SESSIONS * ROUNDS;
    expect(await state.db.collection('payments').countDocuments(scope)).toBe(sales);
    expect(
      await state.db.collection('orders').countDocuments({
        ...scope,
        status: 'completed',
        payment_status: 'paid',
        total_amount: 11_300,
      }),
    ).toBe(sales);
    expect(
      await state.db.collection('tables').countDocuments({
        ...scope,
        status: 'available',
        active_order_id: null,
      }),
    ).toBe(SESSIONS);

    const metrics = {
      read: stats(reads),
      mutation: stats([...creations, ...updates]),
      checkout: stats(checkouts),
    };
    const cpu = cpus();
    console.info(
      JSON.stringify({
        network: 'HTTP loopback (127.0.0.1)',
        cpu: cpu[0]?.model,
        logicalCpus: cpu.length,
        ramMiB: Math.round(totalmem() / 2 ** 20),
        node: process.version,
        sessions: SESSIONS,
        rounds: ROUNDS,
        pollMs: POLL_MS,
        catalogItems: CATALOG_SIZE,
        posInit,
        publicMenu,
        createOrder: stats(creations),
        ...metrics,
      }),
    );
    expect(metrics.read.p95Ms).toBeLessThanOrEqual(1_000);
    expect(metrics.mutation.p95Ms).toBeLessThanOrEqual(2_000);
    expect(metrics.checkout.p95Ms).toBeLessThanOrEqual(3_000);
  } finally {
    await state.close();
  }
}, 150_000);
