import {
  canAddOrderItems,
  canCancelOrder,
  canCancelOrderItem,
  canCheckoutOrder,
  canConfirmOrder,
  canEditOrderItem,
  canProgressOrderItem,
  canSetOrderDiscount,
} from '../../../src/modules/orders/domain/order-policy';
import type {
  OrderAvailabilityContext,
  OrderPolicyContext,
  OrderPolicyResult,
} from '../../../src/modules/orders/domain/order-policy';
import type { OrderItemStatus } from '../../../src/modules/orders/order.constants';

function context(
  order: Partial<OrderPolicyContext['order']> = {},
  role: OrderPolicyContext['role'] = 'owner',
): OrderPolicyContext {
  return {
    role,
    order: {
      status: 'confirmed',
      paymentStatus: 'unpaid',
      source: 'pos',
      totalAmount: 100000,
      items: [
        { status: 'pending', quantity: 2 },
        { status: 'pending', quantity: 1 },
      ],
      ...order,
    },
  };
}

const available: OrderAvailabilityContext = {
  platformStatus: 'active',
  isSaleable: true,
};
const unavailable: OrderAvailabilityContext = {
  platformStatus: 'suspended',
  isSaleable: false,
};

function withItem(status: OrderItemStatus): OrderPolicyContext['order']['items'] {
  return [
    { status, quantity: 2 },
    { status: 'pending', quantity: 1 },
  ];
}

describe('Order policy: SRS §9 and §11', () => {
  it.each(['owner', 'staff'] as const)('lets %s confirm only a pending QR order', (role) => {
    expect(canConfirmOrder(context({ status: 'pending', source: 'qr' }, role))).toEqual({
      allowed: true,
    });
    expect(canConfirmOrder(context({ status: 'pending', source: 'pos' }, role))).toEqual({
      allowed: false,
      reason: 'ORDER_STATUS_INVALID',
    });
    expect(canConfirmOrder(context({ source: 'qr' }, role))).toEqual({
      allowed: false,
      reason: 'ORDER_STATUS_INVALID',
    });
  });

  it.each(['owner', 'staff'] as const)(
    'lets %s add saleable items to a confirmed order',
    (role) => {
      expect(canAddOrderItems(context({}, role), available)).toEqual({
        allowed: true,
      });
      expect(
        canAddOrderItems(context({ status: 'pending', source: 'qr' }, role), available),
      ).toEqual({ allowed: false, reason: 'ORDER_STATUS_INVALID' });
      expect(canAddOrderItems(context({}, role), unavailable)).toEqual({
        allowed: false,
        reason: 'PLATFORM_SUSPENDED',
      });
      expect(
        canAddOrderItems(context({}, role), {
          ...available,
          isSaleable: false,
        }),
      ).toEqual({ allowed: false, reason: 'ITEM_UNAVAILABLE' });
    },
  );

  it.each(['pending', 'confirmed'] as const)(
    'allows notes, same quantity and reductions on %s orders while suspended',
    (status) => {
      const current = context({ status });
      expect(canEditOrderItem(current, 0, {}, unavailable)).toEqual({
        allowed: true,
      });
      expect(canEditOrderItem(current, 0, { quantity: 2 }, unavailable)).toEqual({ allowed: true });
      expect(canEditOrderItem(current, 0, { quantity: 1 }, unavailable)).toEqual({ allowed: true });
    },
  );

  it('requires platform availability and a saleable item only when quantity increases', () => {
    expect(canEditOrderItem(context(), 0, { quantity: 99 }, available)).toEqual({ allowed: true });
    expect(canEditOrderItem(context(), 0, { quantity: 3 }, unavailable)).toEqual({
      allowed: false,
      reason: 'PLATFORM_SUSPENDED',
    });
    expect(
      canEditOrderItem(context(), 0, { quantity: 3 }, { ...available, isSaleable: false }),
    ).toEqual({ allowed: false, reason: 'ITEM_UNAVAILABLE' });
  });

  it.each(['preparing', 'ready', 'served', 'cancelled'] as const)(
    'rejects edits and edit no-ops for a %s item',
    (status) => {
      const current = context({ items: withItem(status) });
      expect(canEditOrderItem(current, 0, {}, available)).toEqual({
        allowed: false,
        reason: 'ITEM_STATUS_INVALID',
      });
      expect(canEditOrderItem(current, 0, { quantity: 2 }, available)).toEqual({
        allowed: false,
        reason: 'ITEM_STATUS_INVALID',
      });
    },
  );

  it.each([0, 100, 1.5, Number.NaN, Number.POSITIVE_INFINITY])(
    'rejects quantity %s',
    (quantity) => {
      expect(canEditOrderItem(context(), 0, { quantity }, available)).toEqual({
        allowed: false,
        reason: 'INVALID_QUANTITY',
      });
    },
  );

  it.each([-1, 0.5, 2, Number.NaN, Number.POSITIVE_INFINITY])(
    'does not resolve invalid item index %s',
    (index) => {
      const current = context();
      for (const result of [
        canEditOrderItem(current, index, {}, available),
        canProgressOrderItem(current, index, 'preparing'),
        canCancelOrderItem(current, index),
      ]) {
        expect(result).toEqual({ allowed: false, reason: 'ITEM_NOT_FOUND' });
      }
    },
  );

  it.each([
    ['pending', 'preparing'],
    ['preparing', 'ready'],
    ['ready', 'served'],
  ] satisfies ReadonlyArray<readonly [OrderItemStatus, OrderItemStatus]>)(
    'allows only the next item step %s → %s',
    (from, to) => {
      for (const role of ['owner', 'staff'] as const) {
        expect(canProgressOrderItem(context({ items: withItem(from) }, role), 0, to)).toEqual({
          allowed: true,
        });
      }
    },
  );

  it.each([
    ['pending', 'pending'],
    ['pending', 'ready'],
    ['pending', 'served'],
    ['pending', 'cancelled'],
    ['preparing', 'pending'],
    ['preparing', 'preparing'],
    ['preparing', 'served'],
    ['preparing', 'cancelled'],
    ['ready', 'preparing'],
    ['ready', 'ready'],
    ['ready', 'cancelled'],
    ['served', 'served'],
    ['served', 'cancelled'],
    ['cancelled', 'pending'],
    ['cancelled', 'cancelled'],
  ] satisfies ReadonlyArray<readonly [OrderItemStatus, OrderItemStatus]>)(
    'rejects item skip, reversal, no-op or cancellation %s → %s',
    (from, to) => {
      expect(canProgressOrderItem(context({ items: withItem(from) }), 0, to)).toEqual({
        allowed: false,
        reason: 'ITEM_STATUS_INVALID',
      });
    },
  );

  it('does not progress an item before QR confirmation', () => {
    expect(
      canProgressOrderItem(context({ status: 'pending', source: 'qr' }), 0, 'preparing'),
    ).toEqual({ allowed: false, reason: 'ORDER_STATUS_INVALID' });
  });

  it.each(['pending', 'preparing', 'ready'] as const)(
    'allows an owner to cancel a %s item',
    (status) => {
      expect(canCancelOrderItem(context({ items: withItem(status) }), 0)).toEqual({
        allowed: true,
      });
    },
  );

  it('limits staff cancellation to pending items', () => {
    expect(canCancelOrderItem(context({}, 'staff'), 0)).toEqual({
      allowed: true,
    });
    for (const status of ['preparing', 'ready'] as const) {
      expect(canCancelOrderItem(context({ items: withItem(status) }, 'staff'), 0)).toEqual({
        allowed: false,
        reason: 'FORBIDDEN',
      });
    }
  });

  it.each(['served', 'cancelled'] as const)('never cancels a %s item', (status) => {
    for (const role of ['owner', 'staff'] as const) {
      expect(canCancelOrderItem(context({ items: withItem(status) }, role), 0)).toEqual({
        allowed: false,
        reason: 'ITEM_STATUS_INVALID',
      });
    }
  });

  it('rejects cancellation of the last chargeable line even when cancelled snapshots remain', () => {
    const current = context({
      items: [
        { status: 'pending', quantity: 99 },
        { status: 'cancelled', quantity: 1 },
      ],
    });
    expect(canCancelOrderItem(current, 0)).toEqual({
      allowed: false,
      reason: 'LAST_ITEM',
    });
  });

  it('allows staff to reject only pending QR orders', () => {
    expect(canCancelOrder(context({ status: 'pending', source: 'qr' }, 'staff'))).toEqual({
      allowed: true,
    });
    expect(canCancelOrder(context({ status: 'pending', source: 'pos' }, 'staff'))).toEqual({
      allowed: false,
      reason: 'FORBIDDEN',
    });
    expect(canCancelOrder(context({ source: 'qr' }, 'staff'))).toEqual({
      allowed: false,
      reason: 'FORBIDDEN',
    });
  });

  it.each(['pending', 'confirmed'] as const)(
    'lets an owner cancel a whole %s order without cancelling its last item',
    (status) => {
      const current = context({
        status,
        items: [{ status: 'pending', quantity: 1 }],
      });
      expect(canCancelOrderItem(current, 0)).toEqual({
        allowed: false,
        reason: 'LAST_ITEM',
      });
      expect(canCancelOrder(current)).toEqual({ allowed: true });
    },
  );

  it('blocks whole-order cancellation after any item has been served', () => {
    expect(canCancelOrder(context({ items: withItem('served') }))).toEqual({
      allowed: false,
      reason: 'ITEM_ALREADY_SERVED',
    });
  });

  it('allows discounts only for the owner on a confirmed, unpaid order', () => {
    expect(canSetOrderDiscount(context())).toEqual({ allowed: true });
    expect(canSetOrderDiscount(context({}, 'staff'))).toEqual({
      allowed: false,
      reason: 'FORBIDDEN',
    });
    expect(canSetOrderDiscount(context({ status: 'pending', source: 'qr' }))).toEqual({
      allowed: false,
      reason: 'ORDER_STATUS_INVALID',
    });
  });

  it.each(['owner', 'staff'] as const)(
    'lets %s checkout when every chargeable item is served',
    (role) => {
      expect(
        canCheckoutOrder(
          context(
            {
              items: [
                { status: 'served', quantity: 1 },
                { status: 'cancelled', quantity: 1 },
              ],
            },
            role,
          ),
        ),
      ).toEqual({ allowed: true });
    },
  );

  it.each(['pending', 'preparing', 'ready'] as const)(
    'blocks checkout with a %s item',
    (status) => {
      expect(
        canCheckoutOrder(
          context({
            items: [
              { status: 'served', quantity: 1 },
              { status, quantity: 1 },
            ],
          }),
        ),
      ).toEqual({ allowed: false, reason: 'ITEMS_NOT_SERVED' });
    },
  );

  it('blocks checkout before confirmation or without chargeable items', () => {
    expect(
      canCheckoutOrder(
        context({
          status: 'pending',
          source: 'qr',
          items: [{ status: 'served', quantity: 1 }],
        }),
      ),
    ).toEqual({ allowed: false, reason: 'ORDER_STATUS_INVALID' });
    expect(canCheckoutOrder(context({ items: [] }))).toEqual({
      allowed: false,
      reason: 'ITEMS_NOT_SERVED',
    });
    expect(canCheckoutOrder(context({ items: [{ status: 'cancelled', quantity: 1 }] }))).toEqual({
      allowed: false,
      reason: 'ITEMS_NOT_SERVED',
    });
  });

  it.each([0, -1, 0.5, Number.NaN, Number.POSITIVE_INFINITY, Number.MAX_SAFE_INTEGER + 1])(
    'blocks checkout with invalid total %s',
    (totalAmount) => {
      expect(
        canCheckoutOrder(context({ totalAmount, items: [{ status: 'served', quantity: 1 }] })),
      ).toEqual({ allowed: false, reason: 'INVALID_TOTAL' });
    },
  );

  const mutations: ReadonlyArray<
    readonly [string, (current: OrderPolicyContext) => OrderPolicyResult]
  > = [
    ['confirm', canConfirmOrder],
    ['add', (current) => canAddOrderItems(current, available)],
    ['edit', (current) => canEditOrderItem(current, 0, { quantity: 2 }, available)],
    ['progress', (current) => canProgressOrderItem(current, 0, 'preparing')],
    ['cancel item', (current) => canCancelOrderItem(current, 0)],
    ['cancel order', canCancelOrder],
    ['discount', canSetOrderDiscount],
    ['checkout', canCheckoutOrder],
  ];

  it.each(mutations)(
    'blocks %s on terminal orders, including cancelled/unpaid',
    (_name, decide) => {
      for (const status of ['completed', 'cancelled'] as const) {
        expect(decide(context({ status }))).toEqual({
          allowed: false,
          reason: 'ORDER_CLOSED',
        });
      }
    },
  );

  it.each(mutations)(
    'blocks %s after payment, including otherwise valid no-ops',
    (_name, decide) => {
      expect(decide(context({ paymentStatus: 'paid' }))).toEqual({
        allowed: false,
        reason: 'ORDER_PAID',
      });
    },
  );

  it('does not mutate frozen item snapshots or totals during whole-order cancellation', () => {
    const current: OrderPolicyContext = Object.freeze({
      role: 'owner',
      order: Object.freeze({
        status: 'confirmed',
        paymentStatus: 'unpaid',
        source: 'pos',
        totalAmount: 100000,
        items: Object.freeze([Object.freeze({ status: 'ready', quantity: 2 })]),
      }),
    });
    const before = JSON.stringify(current);
    expect(canCancelOrder(current)).toEqual({ allowed: true });
    expect(canCancelOrder(current)).toEqual({ allowed: true });
    expect(JSON.stringify(current)).toBe(before);
  });
});
