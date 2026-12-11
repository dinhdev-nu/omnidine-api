import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Schema as MongooseSchema, Types } from 'mongoose';
import { hasCodePointLength } from 'src/infrastructure/validation/code-point-length';
import { rateUnits } from 'src/modules/orders/domain/order-totals';
import { HOURS_TIME_PATTERN, isValidOperatingHours } from '../domain/operating-hours';
import {
  PLATFORM_STATUSES,
  RESTAURANT_LIMITS,
  RESTAURANT_SLUG_PATTERN,
} from '../restaurant.constants';
import type { PlatformStatus } from '../restaurant.constants';

@Schema({ _id: false, strict: 'throw', versionKey: false })
class HoursSlot {
  @Prop({ type: Number, required: true, min: 0, max: 6, validate: Number.isInteger })
  declare day: number;

  @Prop({ type: Boolean, required: true })
  declare is_closed: boolean;

  @Prop({ type: String, match: HOURS_TIME_PATTERN })
  declare open_time?: string;

  @Prop({ type: String, match: HOURS_TIME_PATTERN })
  declare close_time?: string;
}

const HoursSlotSchema = SchemaFactory.createForClass(HoursSlot);

@Schema({
  collection: 'restaurants',
  timestamps: { createdAt: 'created_at', updatedAt: 'updated_at' },
  strict: 'throw',
})
export class Restaurant {
  declare _id: Types.ObjectId;
  declare __v: number;

  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'User', required: true, immutable: true })
  declare owner_id: Types.ObjectId;

  @Prop({
    type: String,
    required: true,
    trim: true,
    validate: (value: unknown): boolean => hasCodePointLength(value, 1, RESTAURANT_LIMITS.name),
  })
  declare name: string;

  @Prop({
    type: String,
    required: true,
    immutable: true,
    match: RESTAURANT_SLUG_PATTERN,
    minlength: RESTAURANT_LIMITS.slugMin,
    maxlength: RESTAURANT_LIMITS.slugMax,
  })
  declare slug: string;

  @Prop({
    type: String,
    required: true,
    trim: true,
    validate: (value: unknown): boolean => hasCodePointLength(value, 1, RESTAURANT_LIMITS.address),
  })
  declare address: string;

  @Prop({
    type: String,
    required: true,
    trim: true,
    validate: (value: unknown): boolean => hasCodePointLength(value, 1, RESTAURANT_LIMITS.city),
  })
  declare city: string;

  @Prop({
    type: String,
    default: null,
    validate: (value: unknown): boolean =>
      value === null || hasCodePointLength(value, 0, RESTAURANT_LIMITS.phone),
  })
  declare phone: string | null;

  @Prop({
    type: String,
    default: null,
    validate: (value: unknown): boolean =>
      value === null || hasCodePointLength(value, 0, RESTAURANT_LIMITS.description),
  })
  declare description: string | null;

  @Prop({ type: String, default: null, maxlength: 2048 })
  declare logo_url: string | null;

  @Prop({ type: String, default: null, select: false })
  declare logo_public_id: string | null;

  @Prop({
    type: [HoursSlotSchema],
    default: null,
    validate: (value: unknown): boolean => value === null || isValidOperatingHours(value),
  })
  declare operating_hours: HoursSlot[] | null;

  @Prop({ type: Boolean, required: true, default: false })
  declare is_published: boolean;

  @Prop({ type: Boolean, required: true, default: false })
  declare accepts_orders: boolean;

  @Prop({ type: String, required: true, enum: PLATFORM_STATUSES, default: 'active' })
  declare platform_status: PlatformStatus;

  @Prop({ type: String, default: null, maxlength: 2000 })
  declare platform_status_reason: string | null;

  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'User', default: null })
  declare platform_status_changed_by_user_id: Types.ObjectId | null;

  @Prop({ type: Date, default: null })
  declare platform_status_changed_at: Date | null;

  @Prop({
    type: Number,
    required: true,
    default: 0,
    validate: (value: number): boolean => rateUnits(value) !== undefined,
  })
  declare tax_rate: number;

  @Prop({
    type: Number,
    required: true,
    default: 0,
    validate: (value: number): boolean => rateUnits(value) !== undefined,
  })
  declare service_charge_rate: number;

  @Prop({ type: Date, default: null })
  declare deleted_at: Date | null;

  declare created_at: Date;
  declare updated_at: Date;
}

export const RestaurantSchema = SchemaFactory.createForClass(Restaurant);

RestaurantSchema.index({ slug: 1 }, { unique: true });
RestaurantSchema.index({ owner_id: 1, deleted_at: 1, created_at: -1, _id: -1 });
RestaurantSchema.index({ platform_status: 1, created_at: -1, _id: -1 });

export type RestaurantRecord = Omit<Restaurant, 'logo_public_id'>;
