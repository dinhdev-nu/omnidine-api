import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Schema as MongooseSchema, Types } from 'mongoose';
import { APP_CURRENCY } from 'src/config/business.constants';
import { hasCodePointLength } from 'src/infrastructure/validation/code-point-length';
import {
  MAX_ORDER_ITEMS,
  ORDER_DISCOUNT_TYPE,
  ORDER_PAYMENT_STATUS,
  ORDER_SOURCE,
  ORDER_STATUS,
  ORDER_TYPE,
} from '../order.constants';
import type {
  OrderDiscountType,
  OrderPaymentStatus,
  OrderSource,
  OrderStatus,
  OrderType,
} from '../order.constants';
import { rateUnits } from '../domain/order-totals';
import { OrderItemSchema } from './order-item.schema';
import type { OrderItem, OrderItemInsert } from './order-item.schema';

interface TableSnapshot {
  table_number: string;
  name: string | null;
}

interface CreationAcknowledgment {
  id: Types.ObjectId;
  order_number: string;
  table: TableSnapshot;
  status: typeof ORDER_STATUS.PENDING;
  total_amount: number;
  currency: typeof APP_CURRENCY;
  created_at: Date;
}

const tableSnapshotSchema = new MongooseSchema<TableSnapshot>(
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
  { _id: false, strict: 'throw', versionKey: false },
);

const acknowledgmentSchema = new MongooseSchema<CreationAcknowledgment>(
  {
    id: { type: MongooseSchema.Types.ObjectId, required: true },
    order_number: { type: String, required: true, maxlength: 40 },
    table: { type: tableSnapshotSchema, required: true },
    status: { type: String, required: true, enum: [ORDER_STATUS.PENDING] },
    total_amount: {
      type: Number,
      required: true,
      min: 1,
      max: Number.MAX_SAFE_INTEGER,
      validate: Number.isSafeInteger,
    },
    currency: { type: String, required: true, enum: [APP_CURRENCY] },
    created_at: { type: Date, required: true },
  },
  { _id: false, strict: 'throw', versionKey: false },
);

function isRate(value: unknown): boolean {
  return typeof value === 'number' && rateUnits(value) !== undefined;
}

@Schema({
  collection: 'orders',
  timestamps: { createdAt: 'created_at', updatedAt: 'updated_at' },
  strict: 'throw',
})
export class Order {
  declare _id: Types.ObjectId;
  declare __v: number;

  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'Restaurant', required: true, immutable: true })
  declare restaurant_id: Types.ObjectId;

  @Prop({ type: String, required: true, maxlength: 40, immutable: true })
  declare order_number: string;

  @Prop({ type: String, required: true, enum: Object.values(ORDER_TYPE), immutable: true })
  declare order_type: OrderType;

  @Prop({ type: String, required: true, enum: Object.values(ORDER_SOURCE), immutable: true })
  declare source: OrderSource;

  @Prop({
    type: String,
    required: true,
    immutable: true,
    lowercase: true,
    match: /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu,
  })
  declare request_id: string;

  @Prop({ type: String, required: true, immutable: true, match: /^[0-9a-f]{64}$/u })
  declare request_fingerprint: string;

  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'Table', default: null })
  declare table_id: Types.ObjectId | null;

  @Prop({ type: tableSnapshotSchema, default: null })
  declare table_snapshot: TableSnapshot | null;

  @Prop({
    type: String,
    default: null,
    validate: (value: unknown): boolean => value === null || hasCodePointLength(value, 0, 120),
  })
  declare customer_name: string | null;

  @Prop({
    type: String,
    default: null,
    validate: (value: unknown): boolean => value === null || hasCodePointLength(value, 0, 30),
  })
  declare customer_phone: string | null;

  @Prop({
    type: String,
    default: null,
    validate: (value: unknown): boolean => value === null || hasCodePointLength(value, 0, 2000),
  })
  declare notes: string | null;

  @Prop({ type: String, required: true, enum: Object.values(ORDER_STATUS) })
  declare status: OrderStatus;

  @Prop({
    type: String,
    required: true,
    enum: Object.values(ORDER_PAYMENT_STATUS),
    default: ORDER_PAYMENT_STATUS.UNPAID,
  })
  declare payment_status: OrderPaymentStatus;

  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'Payment', default: null })
  declare payment_id: Types.ObjectId | null;

  @Prop({
    type: [OrderItemSchema],
    required: true,
    validate: (value: unknown): boolean =>
      Array.isArray(value) && value.length >= 1 && value.length <= MAX_ORDER_ITEMS,
  })
  declare items: OrderItem[];

  @Prop({
    type: Number,
    required: true,
    min: 0,
    max: Number.MAX_SAFE_INTEGER,
    validate: Number.isSafeInteger,
  })
  declare subtotal: number;

  @Prop({
    type: String,
    required: true,
    enum: Object.values(ORDER_DISCOUNT_TYPE),
    default: ORDER_DISCOUNT_TYPE.NONE,
  })
  declare discount_type: OrderDiscountType;

  @Prop({ type: Number, required: true, min: 0, max: Number.MAX_SAFE_INTEGER, default: 0 })
  declare discount_value: number;

  @Prop({
    type: Number,
    required: true,
    min: 0,
    max: Number.MAX_SAFE_INTEGER,
    validate: Number.isSafeInteger,
    default: 0,
  })
  declare discount_amount: number;

  @Prop({ type: Number, required: true, validate: isRate, default: 0 })
  declare tax_rate: number;

  @Prop({ type: Number, required: true, validate: isRate, default: 0 })
  declare service_charge_rate: number;

  @Prop({
    type: Number,
    required: true,
    min: 0,
    max: Number.MAX_SAFE_INTEGER,
    validate: Number.isSafeInteger,
    default: 0,
  })
  declare tax_amount: number;

  @Prop({
    type: Number,
    required: true,
    min: 0,
    max: Number.MAX_SAFE_INTEGER,
    validate: Number.isSafeInteger,
    default: 0,
  })
  declare service_charge_amount: number;

  @Prop({
    type: Number,
    required: true,
    min: 1,
    max: Number.MAX_SAFE_INTEGER,
    validate: Number.isSafeInteger,
  })
  declare total_amount: number;

  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'User', default: null })
  declare created_by_user_id: Types.ObjectId | null;

  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'User', default: null })
  declare confirmed_by_user_id: Types.ObjectId | null;

  @Prop({ type: Date, default: null })
  declare confirmed_at: Date | null;

  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'User', default: null })
  declare cancelled_by_user_id: Types.ObjectId | null;

  @Prop({ type: Date, default: null })
  declare cancelled_at: Date | null;

  @Prop({
    type: String,
    default: null,
    validate: (value: unknown): boolean => value === null || hasCodePointLength(value, 0, 2000),
  })
  declare cancel_reason: string | null;

  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'User', default: null })
  declare discount_by_user_id: Types.ObjectId | null;

  @Prop({
    type: String,
    default: null,
    validate: (value: unknown): boolean => value === null || hasCodePointLength(value, 0, 2000),
  })
  declare discount_reason: string | null;

  @Prop({ type: Date, default: null })
  declare completed_at: Date | null;

  @Prop({ type: String, match: /^[0-9a-f]{64}$/u, immutable: true })
  declare qr_token_hash?: string;

  @Prop({ type: acknowledgmentSchema, immutable: true })
  declare creation_ack_snapshot?: CreationAcknowledgment;

  declare created_at: Date;
  declare updated_at: Date;
}

export const OrderSchema = SchemaFactory.createForClass(Order);

OrderSchema.index({ restaurant_id: 1, order_number: 1 }, { unique: true });
OrderSchema.index(
  { restaurant_id: 1, request_id: 1 },
  { unique: true, partialFilterExpression: { request_id: { $type: 'string' } } },
);
OrderSchema.index(
  { request_id: 1, qr_token_hash: 1 },
  { partialFilterExpression: { source: ORDER_SOURCE.QR } },
);
OrderSchema.index({ restaurant_id: 1, created_at: -1, _id: -1 });
OrderSchema.index({ restaurant_id: 1, status: 1, created_at: -1 });
OrderSchema.index({ restaurant_id: 1, cancelled_at: 1 });

export type OrderRecord = Order;

export type OrderInsert = Pick<
  Order,
  | '_id'
  | 'restaurant_id'
  | 'order_number'
  | 'order_type'
  | 'source'
  | 'request_id'
  | 'request_fingerprint'
  | 'status'
  | 'subtotal'
  | 'total_amount'
> &
  Partial<Omit<Order, '_id' | '__v' | 'created_at' | 'updated_at' | 'items'>> & {
    items: OrderItemInsert[];
  };
