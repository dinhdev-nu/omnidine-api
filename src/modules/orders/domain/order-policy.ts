import {
  MAX_ORDER_ITEM_QUANTITY,
  MIN_ORDER_ITEM_QUANTITY,
  ORDER_ITEM_STATUS,
  ORDER_PAYMENT_STATUS,
  ORDER_SOURCE,
  ORDER_STATUS,
} from '../order.constants';
import type {
  OrderItemStatus,
  OrderPaymentStatus,
  OrderSource,
  OrderStatus,
} from '../order.constants';

export interface OrderPolicyItem {
  readonly status: OrderItemStatus;
  readonly quantity: number;
}

export interface OrderPolicyContext {
  readonly role: 'owner' | 'staff';
  readonly order: {
    readonly status: OrderStatus;
    readonly paymentStatus: OrderPaymentStatus;
    readonly source: OrderSource;
    readonly totalAmount: number;
    readonly items: readonly OrderPolicyItem[];
  };
}

export interface OrderAvailabilityContext {
  readonly platformStatus: 'active' | 'suspended';
  readonly isSaleable: boolean;
}

export type OrderPolicyReason =
  | 'FORBIDDEN'
  | 'ORDER_CLOSED'
  | 'ORDER_PAID'
  | 'ORDER_STATUS_INVALID'
  | 'ITEM_NOT_FOUND'
  | 'ITEM_STATUS_INVALID'
  | 'INVALID_QUANTITY'
  | 'PLATFORM_SUSPENDED'
  | 'ITEM_UNAVAILABLE'
  | 'LAST_ITEM'
  | 'ITEM_ALREADY_SERVED'
  | 'ITEMS_NOT_SERVED'
  | 'INVALID_TOTAL';

export type OrderPolicyResult =
  | { readonly allowed: true }
  | { readonly allowed: false; readonly reason: OrderPolicyReason };

function openUnpaid(context: OrderPolicyContext): OrderPolicyResult {
  if (
    context.order.status === ORDER_STATUS.COMPLETED ||
    context.order.status === ORDER_STATUS.CANCELLED
  ) {
    return { allowed: false, reason: 'ORDER_CLOSED' };
  }
  if (context.order.paymentStatus !== ORDER_PAYMENT_STATUS.UNPAID) {
    return { allowed: false, reason: 'ORDER_PAID' };
  }
  return { allowed: true };
}

function confirmedUnpaid(context: OrderPolicyContext): OrderPolicyResult {
  const open = openUnpaid(context);
  if (!open.allowed) return open;
  return context.order.status === ORDER_STATUS.CONFIRMED
    ? { allowed: true }
    : { allowed: false, reason: 'ORDER_STATUS_INVALID' };
}

function itemAt(context: OrderPolicyContext, index: number): OrderPolicyItem | undefined {
  return Number.isSafeInteger(index) && index >= 0 ? context.order.items[index] : undefined;
}

function increaseAllowed(availability: OrderAvailabilityContext): OrderPolicyResult {
  if (availability.platformStatus !== 'active') {
    return { allowed: false, reason: 'PLATFORM_SUSPENDED' };
  }
  return availability.isSaleable
    ? { allowed: true }
    : { allowed: false, reason: 'ITEM_UNAVAILABLE' };
}

export function canConfirmOrder(context: OrderPolicyContext): OrderPolicyResult {
  const open = openUnpaid(context);
  if (!open.allowed) return open;
  return context.order.status === ORDER_STATUS.PENDING && context.order.source === ORDER_SOURCE.QR
    ? { allowed: true }
    : { allowed: false, reason: 'ORDER_STATUS_INVALID' };
}

export function canAddOrderItems(
  context: OrderPolicyContext,
  availability: OrderAvailabilityContext,
): OrderPolicyResult {
  const confirmed = confirmedUnpaid(context);
  return confirmed.allowed ? increaseAllowed(availability) : confirmed;
}

export function canEditOrderItem(
  context: OrderPolicyContext,
  itemIndex: number,
  change: { readonly quantity?: number },
  availability: OrderAvailabilityContext,
): OrderPolicyResult {
  const open = openUnpaid(context);
  if (!open.allowed) return open;
  const item = itemAt(context, itemIndex);
  if (!item) return { allowed: false, reason: 'ITEM_NOT_FOUND' };
  if (item.status !== ORDER_ITEM_STATUS.PENDING) {
    return { allowed: false, reason: 'ITEM_STATUS_INVALID' };
  }
  if (
    change.quantity !== undefined &&
    (!Number.isSafeInteger(change.quantity) ||
      change.quantity < MIN_ORDER_ITEM_QUANTITY ||
      change.quantity > MAX_ORDER_ITEM_QUANTITY)
  ) {
    return { allowed: false, reason: 'INVALID_QUANTITY' };
  }
  return change.quantity !== undefined && change.quantity > item.quantity
    ? increaseAllowed(availability)
    : { allowed: true };
}

export function canProgressOrderItem(
  context: OrderPolicyContext,
  itemIndex: number,
  targetStatus: OrderItemStatus,
): OrderPolicyResult {
  const confirmed = confirmedUnpaid(context);
  if (!confirmed.allowed) return confirmed;
  const item = itemAt(context, itemIndex);
  if (!item) return { allowed: false, reason: 'ITEM_NOT_FOUND' };
  const nextStatus = {
    [ORDER_ITEM_STATUS.PENDING]: ORDER_ITEM_STATUS.PREPARING,
    [ORDER_ITEM_STATUS.PREPARING]: ORDER_ITEM_STATUS.READY,
    [ORDER_ITEM_STATUS.READY]: ORDER_ITEM_STATUS.SERVED,
    [ORDER_ITEM_STATUS.SERVED]: undefined,
    [ORDER_ITEM_STATUS.CANCELLED]: undefined,
  }[item.status];
  return nextStatus === targetStatus
    ? { allowed: true }
    : { allowed: false, reason: 'ITEM_STATUS_INVALID' };
}

export function canCancelOrderItem(
  context: OrderPolicyContext,
  itemIndex: number,
): OrderPolicyResult {
  const open = openUnpaid(context);
  if (!open.allowed) return open;
  const item = itemAt(context, itemIndex);
  if (!item) return { allowed: false, reason: 'ITEM_NOT_FOUND' };
  if (item.status === ORDER_ITEM_STATUS.SERVED || item.status === ORDER_ITEM_STATUS.CANCELLED) {
    return { allowed: false, reason: 'ITEM_STATUS_INVALID' };
  }
  if (context.role === 'staff' && item.status !== ORDER_ITEM_STATUS.PENDING) {
    return { allowed: false, reason: 'FORBIDDEN' };
  }
  if (
    context.order.items.filter((candidate) => candidate.status !== ORDER_ITEM_STATUS.CANCELLED)
      .length <= 1
  ) {
    return { allowed: false, reason: 'LAST_ITEM' };
  }
  return { allowed: true };
}

export function canCancelOrder(context: OrderPolicyContext): OrderPolicyResult {
  const open = openUnpaid(context);
  if (!open.allowed) return open;
  if (
    context.role === 'staff' &&
    (context.order.status !== ORDER_STATUS.PENDING || context.order.source !== ORDER_SOURCE.QR)
  ) {
    return { allowed: false, reason: 'FORBIDDEN' };
  }
  return context.order.items.some((item) => item.status === ORDER_ITEM_STATUS.SERVED)
    ? { allowed: false, reason: 'ITEM_ALREADY_SERVED' }
    : { allowed: true };
}

export function canSetOrderDiscount(context: OrderPolicyContext): OrderPolicyResult {
  return context.role === 'owner'
    ? confirmedUnpaid(context)
    : { allowed: false, reason: 'FORBIDDEN' };
}

export function canCheckoutOrder(context: OrderPolicyContext): OrderPolicyResult {
  const confirmed = confirmedUnpaid(context);
  if (!confirmed.allowed) return confirmed;
  if (!Number.isSafeInteger(context.order.totalAmount) || context.order.totalAmount <= 0) {
    return { allowed: false, reason: 'INVALID_TOTAL' };
  }
  const activeItems = context.order.items.filter(
    (item) => item.status !== ORDER_ITEM_STATUS.CANCELLED,
  );
  return activeItems.length > 0 &&
    activeItems.every((item) => item.status === ORDER_ITEM_STATUS.SERVED)
    ? { allowed: true }
    : { allowed: false, reason: 'ITEMS_NOT_SERVED' };
}
