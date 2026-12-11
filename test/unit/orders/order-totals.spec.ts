import { calculateOrderTotals } from '../../../src/modules/orders/domain/order-totals';
import type {
  OrderTotals,
  OrderTotalsInput,
} from '../../../src/modules/orders/domain/order-totals';

function input(overrides: Partial<OrderTotalsInput> = {}): OrderTotalsInput {
  return {
    items: [{ unitPrice: 100000, quantity: 1, status: 'pending' }],
    discount: { type: 'none', value: 0 },
    taxRate: 0,
    serviceChargeRate: 0,
    ...overrides,
  };
}

interface MoneyVector {
  readonly name: string;
  readonly subtotal: number;
  readonly discount: OrderTotalsInput['discount'];
  readonly taxRate: number;
  readonly serviceChargeRate: number;
  readonly totals: OrderTotals;
}

const vectors: readonly MoneyVector[] = [
  {
    name: 'M1: no discount or charges',
    subtotal: 100000,
    discount: { type: 'none', value: 0 },
    taxRate: 0,
    serviceChargeRate: 0,
    totals: {
      subtotal: 100000,
      discountAmount: 0,
      taxAmount: 0,
      serviceChargeAmount: 0,
      totalAmount: 100000,
    },
  },
  {
    name: 'M2: fixed discount with both charges on the same base',
    subtotal: 100005,
    discount: { type: 'fixed', value: 10000 },
    taxRate: 0.08,
    serviceChargeRate: 0.05,
    totals: {
      subtotal: 100005,
      discountAmount: 10000,
      taxAmount: 7200,
      serviceChargeAmount: 4500,
      totalAmount: 101705,
    },
  },
  {
    name: 'M3: half-dong percentage discount rounds up',
    subtotal: 3015,
    discount: { type: 'percent', value: 0.1 },
    taxRate: 0.08,
    serviceChargeRate: 0.05,
    totals: {
      subtotal: 3015,
      discountAmount: 302,
      taxAmount: 217,
      serviceChargeAmount: 136,
      totalAmount: 3066,
    },
  },
  {
    name: 'M4: fractional percentage on an odd subtotal',
    subtotal: 19999,
    discount: { type: 'percent', value: 0.125 },
    taxRate: 0.08,
    serviceChargeRate: 0.05,
    totals: {
      subtotal: 19999,
      discountAmount: 2500,
      taxAmount: 1400,
      serviceChargeAmount: 875,
      totalAmount: 19774,
    },
  },
];

describe('Order totals: SRS §10 and Test Plan §5.1', () => {
  it.each(vectors)('$name', (vector) => {
    expect(
      calculateOrderTotals(
        input({
          items: [{ unitPrice: vector.subtotal, quantity: 1, status: 'pending' }],
          discount: vector.discount,
          taxRate: vector.taxRate,
          serviceChargeRate: vector.serviceChargeRate,
        }),
      ),
    ).toEqual({ allowed: true, totals: vector.totals });
  });

  it.each([
    {
      name: 'M5: percentage rounding consumes the entire subtotal',
      subtotal: 1,
      discount: { type: 'percent', value: 0.5 },
    },
    {
      name: 'M6: existing fixed discount exceeds the new subtotal',
      subtotal: 50000,
      discount: { type: 'fixed', value: 100000 },
    },
    {
      name: 'fixed discount equals the subtotal',
      subtotal: 100000,
      discount: { type: 'fixed', value: 100000 },
    },
  ] satisfies ReadonlyArray<{
    name: string;
    subtotal: number;
    discount: OrderTotalsInput['discount'];
  }>)('$name', ({ subtotal, discount }) => {
    expect(
      calculateOrderTotals(
        input({
          items: [{ unitPrice: subtotal, quantity: 1, status: 'pending' }],
          discount,
        }),
      ),
    ).toEqual({ allowed: false, kind: 'conflict', reason: 'DISCOUNT_INVALID' });
  });

  it('rounds half-dong tax and service individually before adding them', () => {
    expect(
      calculateOrderTotals(
        input({
          items: [{ unitPrice: 1, quantity: 1, status: 'pending' }],
          taxRate: 0.5,
          serviceChargeRate: 0.5,
        }),
      ),
    ).toEqual({
      allowed: true,
      totals: {
        subtotal: 1,
        discountAmount: 0,
        taxAmount: 1,
        serviceChargeAmount: 1,
        totalAmount: 3,
      },
    });
  });

  it.each([
    { rate: 0.000001, tax: 1 },
    { rate: 0.000123, tax: 123 },
    { rate: 0.123456, tax: 123456 },
    { rate: 1, tax: 1000000 },
  ])('normalizes the exact decimal rate $rate into integer ppm', ({ rate, tax }) => {
    expect(
      calculateOrderTotals(
        input({
          items: [{ unitPrice: 1000000, quantity: 1, status: 'pending' }],
          taxRate: rate,
        }),
      ),
    ).toEqual({
      allowed: true,
      totals: {
        subtotal: 1000000,
        discountAmount: 0,
        taxAmount: tax,
        serviceChargeAmount: 0,
        totalAmount: 1000000 + tax,
      },
    });
  });

  it.each(['fixed', 'percent'] as const)('accepts a zero %s discount', (type) => {
    expect(calculateOrderTotals(input({ discount: { type, value: 0 } }))).toEqual({
      allowed: true,
      totals: {
        subtotal: 100000,
        discountAmount: 0,
        taxAmount: 0,
        serviceChargeAmount: 0,
        totalAmount: 100000,
      },
    });
  });

  it('accepts the largest six-decimal percentage while leaving a positive base', () => {
    expect(
      calculateOrderTotals(
        input({
          items: [{ unitPrice: 1000000, quantity: 1, status: 'pending' }],
          discount: { type: 'percent', value: 0.999999 },
        }),
      ),
    ).toEqual({
      allowed: true,
      totals: {
        subtotal: 1000000,
        discountAmount: 999999,
        taxAmount: 0,
        serviceChargeAmount: 0,
        totalAmount: 1,
      },
    });
  });

  it('uses snapshot price times quantity and excludes cancelled lines', () => {
    expect(
      calculateOrderTotals(
        input({
          items: [
            { unitPrice: 50000, quantity: 2, status: 'served' },
            { unitPrice: 30000, quantity: 3, status: 'cancelled' },
            { unitPrice: 7, quantity: 99, status: 'ready' },
          ],
        }),
      ),
    ).toEqual({
      allowed: true,
      totals: {
        subtotal: 100693,
        discountAmount: 0,
        taxAmount: 0,
        serviceChargeAmount: 0,
        totalAmount: 100693,
      },
    });
  });

  it.each([0, -1, 0.5, Number.NaN, Number.POSITIVE_INFINITY, Number.MAX_SAFE_INTEGER + 1])(
    'rejects invalid snapshot unit price %s',
    (unitPrice) => {
      expect(
        calculateOrderTotals(input({ items: [{ unitPrice, quantity: 1, status: 'pending' }] })),
      ).toEqual({
        allowed: false,
        kind: 'validation',
        reason: 'INVALID_UNIT_PRICE',
      });
    },
  );

  it.each([0, 100, 1.5, Number.NaN, Number.POSITIVE_INFINITY])(
    'rejects invalid quantity %s',
    (quantity) => {
      expect(
        calculateOrderTotals(input({ items: [{ unitPrice: 1, quantity, status: 'pending' }] })),
      ).toEqual({
        allowed: false,
        kind: 'validation',
        reason: 'INVALID_QUANTITY',
      });
    },
  );

  it.each([-1, 0.5, Number.NaN, Number.POSITIVE_INFINITY, Number.MAX_SAFE_INTEGER + 1])(
    'rejects non-integer or invalid fixed discount %s',
    (value) => {
      expect(calculateOrderTotals(input({ discount: { type: 'fixed', value } }))).toEqual({
        allowed: false,
        kind: 'validation',
        reason: 'INVALID_DISCOUNT',
      });
    },
  );

  it.each([-0.1, 1, 0.1234567, 1e-7, Number.NaN, Number.POSITIVE_INFINITY])(
    'rejects out-of-range or over-precision discount fraction %s',
    (value) => {
      expect(calculateOrderTotals(input({ discount: { type: 'percent', value } }))).toEqual({
        allowed: false,
        kind: 'validation',
        reason: 'INVALID_DISCOUNT',
      });
    },
  );

  it('requires NONE to have value zero', () => {
    expect(calculateOrderTotals(input({ discount: { type: 'none', value: 1 } }))).toEqual({
      allowed: false,
      kind: 'validation',
      reason: 'INVALID_DISCOUNT',
    });
  });

  it.each([-0.1, 1.000001, 0.1234567, 1e-7, Number.NaN, Number.POSITIVE_INFINITY])(
    'rejects invalid tax and service rate %s',
    (rate) => {
      for (const field of ['taxRate', 'serviceChargeRate'] as const) {
        expect(calculateOrderTotals(input({ [field]: rate }))).toEqual({
          allowed: false,
          kind: 'validation',
          reason: 'INVALID_RATE',
        });
      }
    },
  );

  it.each([
    {
      name: 'line product',
      items: [{ unitPrice: Number.MAX_SAFE_INTEGER, quantity: 2, status: 'pending' }],
    },
    {
      name: 'subtotal sum',
      items: [
        { unitPrice: 4503599627370496, quantity: 1, status: 'pending' },
        { unitPrice: 4503599627370496, quantity: 1, status: 'pending' },
      ],
    },
  ] satisfies ReadonlyArray<{
    name: string;
    items: OrderTotalsInput['items'];
  }>)('rejects unsafe $name before converting to Number', ({ items }) => {
    expect(calculateOrderTotals(input({ items }))).toEqual({
      allowed: false,
      kind: 'validation',
      reason: 'UNSAFE_AMOUNT',
    });
  });

  it('allows a safe boundary amount but rejects overflow after applying charges', () => {
    const large = input({
      items: [{ unitPrice: Number.MAX_SAFE_INTEGER, quantity: 1, status: 'served' }],
    });
    expect(calculateOrderTotals(large)).toEqual({
      allowed: true,
      totals: {
        subtotal: Number.MAX_SAFE_INTEGER,
        discountAmount: 0,
        taxAmount: 0,
        serviceChargeAmount: 0,
        totalAmount: Number.MAX_SAFE_INTEGER,
      },
    });
    expect(calculateOrderTotals({ ...large, taxRate: 1 })).toEqual({
      allowed: false,
      kind: 'validation',
      reason: 'UNSAFE_AMOUNT',
    });
  });

  it('rejects orders with no remaining chargeable line', () => {
    expect(calculateOrderTotals(input({ items: [] }))).toEqual({
      allowed: false,
      kind: 'conflict',
      reason: 'NO_CHARGEABLE_ITEMS',
    });
    expect(
      calculateOrderTotals(input({ items: [{ unitPrice: 10, quantity: 1, status: 'cancelled' }] })),
    ).toEqual({
      allowed: false,
      kind: 'conflict',
      reason: 'NO_CHARGEABLE_ITEMS',
    });
  });

  it('enforces the maximum persisted order line count', () => {
    const items = Array.from({ length: 1001 }, () => ({
      unitPrice: 1,
      quantity: 1,
      status: 'pending' as const,
    }));
    expect(calculateOrderTotals(input({ items }))).toEqual({
      allowed: false,
      kind: 'validation',
      reason: 'INVALID_ITEM_COUNT',
    });
  });

  it('does not mutate frozen snapshots and returns JSON-safe integer totals deterministically', () => {
    const frozen: OrderTotalsInput = Object.freeze({
      items: Object.freeze([
        Object.freeze({
          unitPrice: 3015,
          quantity: 1,
          status: 'pending' as const,
        }),
      ]),
      discount: Object.freeze({ type: 'percent' as const, value: 0.1 }),
      taxRate: 0.08,
      serviceChargeRate: 0.05,
    });
    const before = JSON.stringify(frozen);
    const result = calculateOrderTotals(frozen);
    expect(result).toEqual({
      allowed: true,
      totals: {
        subtotal: 3015,
        discountAmount: 302,
        taxAmount: 217,
        serviceChargeAmount: 136,
        totalAmount: 3066,
      },
    });
    expect(calculateOrderTotals(frozen)).toEqual(result);
    expect(JSON.stringify(frozen)).toBe(before);
    expect(() => JSON.stringify(result)).not.toThrow();
    if (!result.allowed) throw new Error('The frozen standard vector should be valid.');
    expect(Object.values(result.totals).every(Number.isSafeInteger)).toBe(true);
  });
});
