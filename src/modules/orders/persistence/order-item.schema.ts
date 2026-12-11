import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Schema as MongooseSchema, Types } from 'mongoose';
import { hasCodePointLength } from 'src/infrastructure/validation/code-point-length';
import {
  MAX_ORDER_ITEM_QUANTITY,
  MIN_ORDER_ITEM_QUANTITY,
  ORDER_ITEM_STATUS,
} from '../order.constants';
import type { OrderItemStatus } from '../order.constants';

@Schema({
  strict: 'throw',
  versionKey: false,
  timestamps: { createdAt: false, updatedAt: 'updated_at' },
})
export class OrderItem {
  declare _id: Types.ObjectId;

  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'MenuItem', required: true })
  declare menu_item_id: Types.ObjectId;

  @Prop({
    type: String,
    required: true,
    validate: (value: unknown): boolean => hasCodePointLength(value, 1, 150),
  })
  declare item_name: string;

  @Prop({
    type: Number,
    required: true,
    min: 1,
    max: Number.MAX_SAFE_INTEGER,
    validate: Number.isSafeInteger,
  })
  declare unit_price: number;

  @Prop({
    type: Number,
    required: true,
    min: MIN_ORDER_ITEM_QUANTITY,
    max: MAX_ORDER_ITEM_QUANTITY,
    validate: Number.isSafeInteger,
  })
  declare quantity: number;

  @Prop({
    type: Number,
    required: true,
    min: 0,
    max: Number.MAX_SAFE_INTEGER,
    validate: Number.isSafeInteger,
  })
  declare total_price: number;

  @Prop({
    type: String,
    default: null,
    validate: (value: unknown): boolean => value === null || hasCodePointLength(value, 0, 2000),
  })
  declare notes: string | null;

  @Prop({
    type: String,
    required: true,
    enum: Object.values(ORDER_ITEM_STATUS),
    default: ORDER_ITEM_STATUS.PENDING,
  })
  declare status: OrderItemStatus;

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

  declare updated_at: Date;
}

export const OrderItemSchema = SchemaFactory.createForClass(OrderItem);

export type OrderItemInsert = Pick<
  OrderItem,
  'menu_item_id' | 'item_name' | 'unit_price' | 'quantity' | 'total_price'
> &
  Partial<Omit<OrderItem, 'updated_at'>>;
