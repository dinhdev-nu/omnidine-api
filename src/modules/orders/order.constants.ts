export const ORDER_STATUS = {
  PENDING: 'pending',
  CONFIRMED: 'confirmed',
  COMPLETED: 'completed',
  CANCELLED: 'cancelled',
} as const;

export const ORDER_PAYMENT_STATUS = {
  UNPAID: 'unpaid',
  PAID: 'paid',
} as const;

export const ORDER_TYPE = {
  DINE_IN: 'dine_in',
  TAKEAWAY: 'takeaway',
} as const;

export const ORDER_SOURCE = {
  POS: 'pos',
  QR: 'qr',
} as const;

export const ORDER_ITEM_STATUS = {
  PENDING: 'pending',
  PREPARING: 'preparing',
  READY: 'ready',
  SERVED: 'served',
  CANCELLED: 'cancelled',
} as const;

export const ORDER_DISCOUNT_TYPE = {
  NONE: 'none',
  FIXED: 'fixed',
  PERCENT: 'percent',
} as const;

export const MIN_ORDER_ITEM_QUANTITY = 1;
export const MAX_ORDER_ITEM_QUANTITY = 99;
export const MAX_ORDER_ITEMS = 1000;
export const MAX_ORDER_REQUEST_ITEMS = 100;
export const ORDER_LIMITS = {
  customerName: 120,
  customerPhone: 30,
  notes: 2000,
  reason: 500,
} as const;

export type OrderStatus = (typeof ORDER_STATUS)[keyof typeof ORDER_STATUS];
export type OrderPaymentStatus = (typeof ORDER_PAYMENT_STATUS)[keyof typeof ORDER_PAYMENT_STATUS];
export type OrderType = (typeof ORDER_TYPE)[keyof typeof ORDER_TYPE];
export type OrderSource = (typeof ORDER_SOURCE)[keyof typeof ORDER_SOURCE];
export type OrderItemStatus = (typeof ORDER_ITEM_STATUS)[keyof typeof ORDER_ITEM_STATUS];
export type OrderDiscountType = (typeof ORDER_DISCOUNT_TYPE)[keyof typeof ORDER_DISCOUNT_TYPE];
