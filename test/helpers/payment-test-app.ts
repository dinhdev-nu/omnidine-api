import { Types } from 'mongoose';
import { randomUUID } from 'node:crypto';
import { record, string } from './auth-test-app';
import type { AuthHttpResult } from './auth-test-app';
import { orderItems, orderTestApp, version } from './order-test-app';
import type { OrderScenario, OrderTestApp } from './order-test-app';
import type { TenantActor } from './tenant-test-app';

export function amount(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value))
    throw new Error('Expected a safe integer amount.');
  return value;
}

export function cashInput(
  order: Record<string, unknown>,
  input: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    method: 'cash',
    idempotency_key: randomUUID(),
    expected_version: version(order),
    expected_total: amount(order.total_amount),
    cash_tendered: amount(order.total_amount) + 10_000,
    ...input,
  };
}

export function bankInput(
  order: Record<string, unknown>,
  input: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    method: 'banking_transfer',
    idempotency_key: randomUUID(),
    expected_version: version(order),
    expected_total: amount(order.total_amount),
    reference_number: `BANK-${randomUUID()}`,
    confirmed_received: true,
    ...input,
  };
}

export interface PaymentTestApp extends OrderTestApp {
  ready(
    scenario: OrderScenario,
    type?: 'dine_in' | 'takeaway',
    input?: Record<string, unknown>,
  ): Promise<Record<string, unknown>>;
  serve(
    scenario: OrderScenario,
    order: Record<string, unknown>,
    actor?: TenantActor,
  ): Promise<Record<string, unknown>>;
  checkout(
    scenario: OrderScenario,
    order: Record<string, unknown>,
    input?: Record<string, unknown>,
    actor?: TenantActor,
  ): Promise<AuthHttpResult>;
}

export async function paymentTestApp(): Promise<PaymentTestApp> {
  const state = await orderTestApp();
  const ownRestaurants: Types.ObjectId[] = [];
  async function serve(
    scenario: OrderScenario,
    order: Record<string, unknown>,
    actor = scenario.owner,
  ): Promise<Record<string, unknown>> {
    let current = order;
    for (const item of orderItems(order)) {
      if (item.status === 'cancelled') continue;
      for (const status of ['preparing', 'ready', 'served']) {
        const response = await state.request(
          `/restaurants/${scenario.restaurantId}/orders/${string(order.id)}/items/${string(item.id)}/status`,
          { expected_version: version(current), status },
          { method: 'PATCH', token: actor.token },
        );
        if (response.status !== 200) throw new Error('Expected valid HTTP item progression.');
        current = response.data;
      }
    }
    return current;
  }
  return {
    ...state,
    async scenario(input = {}) {
      const scenario = await state.scenario(input);
      ownRestaurants.push(new Types.ObjectId(scenario.restaurantId));
      return scenario;
    },
    serve,
    async ready(scenario, type = 'dine_in', input = {}) {
      const result = await state.pos(scenario, {
        order_type: type,
        ...(type === 'dine_in' ? { table_id: scenario.table.id } : {}),
        ...input,
      });
      if (result.status !== 201) throw new Error('Expected a confirmed POS Order fixture.');
      return serve(scenario, record(result.data.order));
    },
    checkout: (scenario, order, input = cashInput(order), actor = scenario.owner) =>
      state.request(
        `/restaurants/${scenario.restaurantId}/orders/${string(order.id)}/payments`,
        input,
        { token: actor.token },
      ),
    async close() {
      try {
        await state.db
          .collection('payments')
          .deleteMany({ restaurant_id: { $in: ownRestaurants } });
      } finally {
        await state.close();
      }
    },
  };
}
