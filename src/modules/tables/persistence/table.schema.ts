import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Schema as MongooseSchema, Types } from 'mongoose';
import { hasCodePointLength } from 'src/infrastructure/validation/code-point-length';
import { TABLE_LIMITS, TABLE_STATUSES } from '../table.constants';
import type { TableStatus } from '../table.constants';

@Schema({
  collection: 'tables',
  timestamps: { createdAt: 'created_at', updatedAt: 'updated_at' },
  strict: 'throw',
  versionKey: false,
})
export class Table {
  declare _id: Types.ObjectId;

  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'Restaurant', required: true, immutable: true })
  declare restaurant_id: Types.ObjectId;

  @Prop({
    type: String,
    required: true,
    trim: true,
    validate: (value: unknown): boolean => hasCodePointLength(value, 1, TABLE_LIMITS.number),
  })
  declare table_number: string;

  @Prop({
    type: String,
    default: null,
    validate: (value: unknown): boolean =>
      value === null || hasCodePointLength(value, 0, TABLE_LIMITS.name),
  })
  declare name: string | null;

  @Prop({
    type: Number,
    required: true,
    min: 1,
    max: TABLE_LIMITS.capacity,
    validate: Number.isInteger,
  })
  declare capacity: number;

  @Prop({
    type: String,
    default: null,
    validate: (value: unknown): boolean =>
      value === null || hasCodePointLength(value, 0, TABLE_LIMITS.notes),
  })
  declare notes: string | null;

  @Prop({ type: Boolean, required: true, default: true })
  declare is_active: boolean;

  @Prop({ type: String, required: true, enum: TABLE_STATUSES, default: 'available' })
  declare status: TableStatus;

  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'Order', default: null })
  declare active_order_id: Types.ObjectId | null;

  @Prop({
    type: String,
    required: true,
    lowercase: true,
    match: /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu,
  })
  declare qr_code: string;

  declare created_at: Date;
  declare updated_at: Date;
}

export const TableSchema = SchemaFactory.createForClass(Table);
TableSchema.index({ restaurant_id: 1, table_number: 1 }, { unique: true });
TableSchema.index({ qr_code: 1 }, { unique: true });
TableSchema.index({ restaurant_id: 1, is_active: 1, status: 1 });

export type TableRecord = Table;
