import {
  MAX_ORDER_ITEMS,
  MAX_ORDER_ITEM_QUANTITY,
  MIN_ORDER_ITEM_QUANTITY,
  ORDER_DISCOUNT_TYPE,
  ORDER_ITEM_STATUS,
} from '../order.constants';
import type { OrderDiscountType, OrderItemStatus } from '../order.constants';

export interface OrderMoneyItem {
  readonly unitPrice: number;
  readonly quantity: number;
  readonly status: OrderItemStatus;
}

export interface OrderTotalsInput {
  readonly items: readonly OrderMoneyItem[];
  readonly discount: {
    readonly type: OrderDiscountType;
    readonly value: number;
  };
  readonly taxRate: number;
  readonly serviceChargeRate: number;
}

export interface OrderTotals {
  readonly subtotal: number;
  readonly discountAmount: number;
  readonly taxAmount: number;
  readonly serviceChargeAmount: number;
  readonly totalAmount: number;
}

export type OrderTotalsResult =
  | { readonly allowed: true; readonly totals: OrderTotals }
  | {
      readonly allowed: false;
      readonly kind: 'validation';
      readonly reason:
        | 'INVALID_ITEM_COUNT'
        | 'INVALID_UNIT_PRICE'
        | 'INVALID_QUANTITY'
        | 'INVALID_RATE'
        | 'INVALID_DISCOUNT'
        | 'UNSAFE_AMOUNT';
    }
  | {
      readonly allowed: false;
      readonly kind: 'conflict';
      readonly reason: 'NO_CHARGEABLE_ITEMS' | 'DISCOUNT_INVALID';
    };

const RATE_SCALE = 1_000_000n;
const HALF_RATE_SCALE = 500_000n;
const MAX_SAFE_AMOUNT = BigInt(Number.MAX_SAFE_INTEGER);

export function rateUnits(rate: number, exclusiveOne = false): bigint | undefined {
  if (!Number.isFinite(rate) || rate < 0 || rate > 1 || (exclusiveOne && rate === 1)) {
    return undefined;
  }
  // Parse the decimal representation: binary multiplication can reject valid six-decimal rates.
  const decimal = /^(\d+)(?:\.(\d+))?(?:e([+-]?\d+))?$/u.exec(rate.toString());
  if (!decimal || decimal[1] === undefined) return undefined;
  const fraction = decimal[2] ?? '';
  const decimalPlaces = fraction.length - Number(decimal[3] ?? '0');
  if (decimalPlaces > 6) return undefined;
  return BigInt(`${decimal[1]}${fraction}`) * 10n ** BigInt(6 - decimalPlaces);
}

function roundedRateAmount(base: bigint, units: bigint): bigint {
  return (base * units + HALF_RATE_SCALE) / RATE_SCALE;
}

export function calculateOrderTotals(input: OrderTotalsInput): OrderTotalsResult {
  if (input.items.length > MAX_ORDER_ITEMS) {
    return { allowed: false, kind: 'validation', reason: 'INVALID_ITEM_COUNT' };
  }
  const taxUnits = rateUnits(input.taxRate);
  const serviceUnits = rateUnits(input.serviceChargeRate);
  if (taxUnits === undefined || serviceUnits === undefined) {
    return { allowed: false, kind: 'validation', reason: 'INVALID_RATE' };
  }

  let subtotal = 0n;
  let activeItems = 0;
  for (const item of input.items) {
    if (!Number.isSafeInteger(item.unitPrice) || item.unitPrice <= 0) {
      return {
        allowed: false,
        kind: 'validation',
        reason: 'INVALID_UNIT_PRICE',
      };
    }
    if (
      !Number.isSafeInteger(item.quantity) ||
      item.quantity < MIN_ORDER_ITEM_QUANTITY ||
      item.quantity > MAX_ORDER_ITEM_QUANTITY
    ) {
      return { allowed: false, kind: 'validation', reason: 'INVALID_QUANTITY' };
    }
    const lineTotal = BigInt(item.unitPrice) * BigInt(item.quantity);
    if (lineTotal > MAX_SAFE_AMOUNT) {
      return { allowed: false, kind: 'validation', reason: 'UNSAFE_AMOUNT' };
    }
    if (item.status !== ORDER_ITEM_STATUS.CANCELLED) {
      activeItems += 1;
      subtotal += lineTotal;
      if (subtotal > MAX_SAFE_AMOUNT) {
        return { allowed: false, kind: 'validation', reason: 'UNSAFE_AMOUNT' };
      }
    }
  }
  if (activeItems === 0) {
    return { allowed: false, kind: 'conflict', reason: 'NO_CHARGEABLE_ITEMS' };
  }

  let discountAmount: bigint;
  if (input.discount.type === ORDER_DISCOUNT_TYPE.NONE) {
    if (input.discount.value !== 0) {
      return { allowed: false, kind: 'validation', reason: 'INVALID_DISCOUNT' };
    }
    discountAmount = 0n;
  } else if (input.discount.type === ORDER_DISCOUNT_TYPE.FIXED) {
    if (!Number.isSafeInteger(input.discount.value) || input.discount.value < 0) {
      return { allowed: false, kind: 'validation', reason: 'INVALID_DISCOUNT' };
    }
    discountAmount = BigInt(input.discount.value);
  } else if (input.discount.type === ORDER_DISCOUNT_TYPE.PERCENT) {
    const percentUnits = rateUnits(input.discount.value, true);
    if (percentUnits === undefined) {
      return { allowed: false, kind: 'validation', reason: 'INVALID_DISCOUNT' };
    }
    discountAmount = roundedRateAmount(subtotal, percentUnits);
  } else {
    return { allowed: false, kind: 'validation', reason: 'INVALID_DISCOUNT' };
  }
  if (discountAmount >= subtotal) {
    return { allowed: false, kind: 'conflict', reason: 'DISCOUNT_INVALID' };
  }

  const base = subtotal - discountAmount;
  const taxAmount = roundedRateAmount(base, taxUnits);
  const serviceChargeAmount = roundedRateAmount(base, serviceUnits);
  const totalAmount = base + taxAmount + serviceChargeAmount;
  if (
    taxAmount > MAX_SAFE_AMOUNT ||
    serviceChargeAmount > MAX_SAFE_AMOUNT ||
    totalAmount > MAX_SAFE_AMOUNT
  ) {
    return { allowed: false, kind: 'validation', reason: 'UNSAFE_AMOUNT' };
  }
  return {
    allowed: true,
    totals: {
      subtotal: Number(subtotal),
      discountAmount: Number(discountAmount),
      taxAmount: Number(taxAmount),
      serviceChargeAmount: Number(serviceChargeAmount),
      totalAmount: Number(totalAmount),
    },
  };
}
