export const PAYMENT_METHOD = {
  CASH: 'cash',
  BANKING_TRANSFER: 'banking_transfer',
} as const;

export const PAYMENT_STATUS = { COMPLETED: 'completed' } as const;

export const PAYMENT_LIMITS = {
  referenceNumber: 120,
  notes: 2000,
} as const;

export type PaymentMethod = (typeof PAYMENT_METHOD)[keyof typeof PAYMENT_METHOD];
export type PaymentStatus = (typeof PAYMENT_STATUS)[keyof typeof PAYMENT_STATUS];
