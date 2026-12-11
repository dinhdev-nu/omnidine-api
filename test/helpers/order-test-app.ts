import { randomUUID } from 'node:crypto';
import { record, string } from './auth-test-app';
import type { AuthHttpResult } from './auth-test-app';
import { catalogTestApp } from './catalog-test-app';
import type { CatalogTestApp } from './catalog-test-app';
import type { TenantActor } from './tenant-test-app';

export interface OrderScenario {
  owner: TenantActor;
  restaurant: Record<string, unknown>;
  restaurantId: string;
  category: Record<string, unknown>;
  menuItem: Record<string, unknown>;
  table: Record<string, unknown>;
}

export interface OrderTestApp extends CatalogTestApp {
  scenario(input?: Record<string, unknown>): Promise<OrderScenario>;
  pos(
    scenario: OrderScenario,
    input?: Record<string, unknown>,
    actor?: TenantActor,
  ): Promise<AuthHttpResult>;
  qr(scenario: OrderScenario, input?: Record<string, unknown>): Promise<AuthHttpResult>;
  getOrder(scenario: OrderScenario, orderId: string): Promise<Record<string, unknown>>;
}

export function orderItems(order: Record<string, unknown>): Record<string, unknown>[] {
  if (!Array.isArray(order.items)) throw new Error('Expected canonical Order items.');
  return order.items.map(record);
}

export function version(order: Record<string, unknown>): number {
  if (typeof order.version !== 'number') throw new Error('Expected canonical Order version.');
  return order.version;
}

export async function orderTestApp(): Promise<OrderTestApp> {
  const state = await catalogTestApp();
  return {
    ...state,
    async scenario(input = {}) {
      const owner = await state.fixture();
      const restaurant = await state.restaurant(owner);
      const restaurantId = string(restaurant.id);
      if (Object.keys(input).length > 0) {
        const updated = await state.request(`/restaurants/${restaurantId}`, input, {
          method: 'PATCH',
          token: owner.token,
        });
        if (updated.status !== 200) throw new Error('Expected valid restaurant profile settings.');
      }
      const category = await state.category(owner, restaurantId);
      const menuItem = await state.item(owner, restaurantId, string(category.id));
      const table = await state.table(owner, restaurantId);
      for (const [action, body] of [
        ['publish', { is_published: true }],
        ['online-orders', { accepts_orders: true }],
      ] as const) {
        const result = await state.request(`/restaurants/${restaurantId}/${action}`, body, {
          method: 'PATCH',
          token: owner.token,
        });
        if (result.status !== 200) throw new Error('Expected an orderable restaurant fixture.');
      }
      return { owner, restaurant, restaurantId, category, menuItem, table };
    },
    pos: (scenario, input = {}, actor = scenario.owner) =>
      state.request(
        `/restaurants/${scenario.restaurantId}/orders`,
        {
          request_id: randomUUID(),
          order_type: 'takeaway',
          items: [{ menu_item_id: scenario.menuItem.id, quantity: 1 }],
          ...input,
        },
        { token: actor.token },
      ),
    qr: (scenario, input = {}) =>
      state.request('/public/orders', {
        request_id: randomUUID(),
        qr_code: scenario.table.qr_code,
        items: [{ menu_item_id: scenario.menuItem.id, quantity: 1 }],
        ...input,
      }),
    async getOrder(scenario, orderId) {
      const result = await state.request(
        `/restaurants/${scenario.restaurantId}/orders/${orderId}`,
        undefined,
        { token: scenario.owner.token },
      );
      if (result.status !== 200) throw new Error('Expected an existing scoped Order.');
      return result.data;
    },
  };
}
