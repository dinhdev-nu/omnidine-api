import { Schema } from 'mongoose';
import type { Types } from 'mongoose';
import { APP_CURRENCY } from 'src/config/business.constants';
import { hasCodePointLength } from 'src/infrastructure/validation/code-point-length';
import { rateUnits } from 'src/modules/orders/domain/order-totals';
import {
  MAX_ORDER_ITEMS,
  MAX_ORDER_ITEM_QUANTITY,
  MIN_ORDER_ITEM_QUANTITY,
  ORDER_DISCOUNT_TYPE,
  ORDER_TYPE,
} from 'src/modules/orders/order.constants';
import type { ReceiptSnapshot } from '../domain/receipt-snapshot';
import { PAYMENT_LIMITS, PAYMENT_METHOD } from '../payment.constants';

export type ReceiptRecord = ReceiptSnapshot<Types.ObjectId>;

const embedded = { _id: false, strict: 'throw', versionKey: false } as const;
const objectId = { type: Schema.Types.ObjectId, required: true };
const money = {
  type: Number,
  required: true,
  min: 0,
  max: Number.MAX_SAFE_INTEGER,
  validate: Number.isSafeInteger,
};
const positiveMoney = { ...money, min: 1 };
const rate = {
  type: Number,
  required: true,
  validate: (value: unknown): boolean =>
    typeof value === 'number' && rateUnits(value) !== undefined,
};

const receiptRestaurantSchema = new Schema<ReceiptRecord['restaurant']>(
  {
    id: objectId,
    name: {
      type: String,
      required: true,
      validate: (value: unknown): boolean => hasCodePointLength(value, 1, 150),
    },
    address: {
      type: String,
      required: true,
      validate: (value: unknown): boolean => hasCodePointLength(value, 1, 300),
    },
    city: {
      type: String,
      required: true,
      validate: (value: unknown): boolean => hasCodePointLength(value, 1, 100),
    },
    phone: {
      type: String,
      default: null,
      validate: (value: unknown): boolean => value === null || hasCodePointLength(value, 0, 30),
    },
  },
  embedded,
);

const receiptTableSchema = new Schema<NonNullable<ReceiptRecord['table']>>(
  {
    table_number: {
      type: String,
      required: true,
      validate: (value: unknown): boolean => hasCodePointLength(value, 1, 30),
    },
    name: {
      type: String,
      default: null,
      validate: (value: unknown): boolean => value === null || hasCodePointLength(value, 0, 100),
    },
  },
  embedded,
);

const receiptLineSchema = new Schema<ReceiptRecord['items'][number]>(
  {
    order_item_id: objectId,
    item_name: {
      type: String,
      required: true,
      validate: (value: unknown): boolean => hasCodePointLength(value, 1, 150),
    },
    unit_price: positiveMoney,
    quantity: { ...money, min: MIN_ORDER_ITEM_QUANTITY, max: MAX_ORDER_ITEM_QUANTITY },
    total_price: money,
    notes: {
      type: String,
      default: null,
      validate: (value: unknown): boolean =>
        value === null || hasCodePointLength(value, 0, PAYMENT_LIMITS.notes),
    },
  },
  embedded,
);

const receiptProcessorSchema = new Schema<ReceiptRecord['processed_by']>(
  {
    user_id: objectId,
    full_name: {
      type: String,
      required: true,
      validate: (value: unknown): boolean => hasCodePointLength(value, 1, 120),
    },
  },
  embedded,
);

export const ReceiptSchema = new Schema<ReceiptRecord>(
  {
    payment_id: objectId,
    payment_number: { type: String, required: true, maxlength: 40 },
    order_id: objectId,
    order_number: { type: String, required: true, maxlength: 40 },
    order_type: { type: String, required: true, enum: Object.values(ORDER_TYPE) },
    restaurant: { type: receiptRestaurantSchema, required: true },
    table: { type: receiptTableSchema, default: null },
    items: {
      type: [receiptLineSchema],
      required: true,
      validate: (value: unknown): boolean =>
        Array.isArray(value) && value.length >= 1 && value.length <= MAX_ORDER_ITEMS,
    },
    subtotal: money,
    discount_type: { type: String, required: true, enum: Object.values(ORDER_DISCOUNT_TYPE) },
    discount_value: { type: Number, required: true, min: 0, max: Number.MAX_SAFE_INTEGER },
    discount_amount: money,
    tax_rate: rate,
    service_charge_rate: rate,
    tax_amount: money,
    service_charge_amount: money,
    total_amount: positiveMoney,
    currency: { type: String, required: true, enum: [APP_CURRENCY] },
    method: { type: String, required: true, enum: Object.values(PAYMENT_METHOD) },
    amount: positiveMoney,
    cash_tendered: {
      ...money,
      required: false,
      default: null,
      validate: (value: unknown): boolean => value === null || Number.isSafeInteger(value),
    },
    change_amount: money,
    reference_number: {
      type: String,
      default: null,
      validate: (value: unknown): boolean =>
        value === null || hasCodePointLength(value, 0, PAYMENT_LIMITS.referenceNumber),
    },
    processed_by: { type: receiptProcessorSchema, required: true },
    processed_at: { type: Date, required: true },
  },
  embedded,
);
