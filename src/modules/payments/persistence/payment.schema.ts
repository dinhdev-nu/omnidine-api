import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Schema as MongooseSchema, Types } from 'mongoose';
import { hasCodePointLength } from 'src/infrastructure/validation/code-point-length';
import type { ReceiptSnapshot } from '../domain/receipt-snapshot';
import { PAYMENT_LIMITS, PAYMENT_METHOD, PAYMENT_STATUS } from '../payment.constants';
import type { PaymentMethod, PaymentStatus } from '../payment.constants';
import { ReceiptSchema } from './receipt.schema';

@Schema({
  collection: 'payments',
  timestamps: { createdAt: 'created_at', updatedAt: 'updated_at' },
  strict: 'throw',
  versionKey: false,
})
export class Payment {
  declare _id: Types.ObjectId;

  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'Restaurant', required: true, immutable: true })
  declare restaurant_id: Types.ObjectId;

  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'Order', required: true, immutable: true })
  declare order_id: Types.ObjectId;

  @Prop({ type: String, required: true, maxlength: 40, immutable: true })
  declare payment_number: string;

  @Prop({
    type: Number,
    required: true,
    min: 1,
    max: Number.MAX_SAFE_INTEGER,
    validate: Number.isSafeInteger,
    immutable: true,
  })
  declare amount: number;

  @Prop({ type: String, required: true, enum: Object.values(PAYMENT_METHOD), immutable: true })
  declare method: PaymentMethod;

  @Prop({ type: String, required: true, enum: Object.values(PAYMENT_STATUS), immutable: true })
  declare status: PaymentStatus;

  @Prop({
    type: Number,
    default: null,
    min: 0,
    max: Number.MAX_SAFE_INTEGER,
    validate: (value: unknown): boolean => value === null || Number.isSafeInteger(value),
    immutable: true,
  })
  declare cash_tendered: number | null;

  @Prop({
    type: Number,
    required: true,
    min: 0,
    max: Number.MAX_SAFE_INTEGER,
    validate: Number.isSafeInteger,
    immutable: true,
  })
  declare change_amount: number;

  @Prop({
    type: String,
    default: null,
    validate: (value: unknown): boolean =>
      value === null || hasCodePointLength(value, 0, PAYMENT_LIMITS.referenceNumber),
    immutable: true,
  })
  declare reference_number: string | null;

  @Prop({
    type: String,
    required: true,
    lowercase: true,
    match: /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu,
    immutable: true,
  })
  declare idempotency_key: string;

  @Prop({ type: String, required: true, match: /^[0-9a-f]{64}$/u, immutable: true })
  declare request_fingerprint: string;

  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'User', required: true, immutable: true })
  declare processed_by_user_id: Types.ObjectId;

  @Prop({ type: Date, required: true, immutable: true })
  declare processed_at: Date;

  @Prop({
    type: String,
    default: null,
    validate: (value: unknown): boolean =>
      value === null || hasCodePointLength(value, 0, PAYMENT_LIMITS.notes),
    immutable: true,
  })
  declare notes: string | null;

  @Prop({ type: ReceiptSchema, required: true, immutable: true })
  declare receipt_snapshot: ReceiptSnapshot;

  declare created_at: Date;
  declare updated_at: Date;
}

export const PaymentSchema = SchemaFactory.createForClass(Payment);

PaymentSchema.index(
  { restaurant_id: 1, payment_number: 1 },
  { unique: true, name: 'uq_payment_number' },
);
PaymentSchema.index(
  { restaurant_id: 1, idempotency_key: 1 },
  { unique: true, name: 'uq_idempotency_key' },
);
PaymentSchema.index(
  { order_id: 1 },
  { unique: true, partialFilterExpression: { status: PAYMENT_STATUS.COMPLETED } },
);
PaymentSchema.index({ restaurant_id: 1, status: 1, processed_at: 1 });

export type PaymentRecord = Payment;
