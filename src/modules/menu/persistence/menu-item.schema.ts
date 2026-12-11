import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Schema as MongooseSchema, Types } from 'mongoose';
import { hasCodePointLength } from 'src/infrastructure/validation/code-point-length';
import { MENU_LIMITS } from '../menu.constants';

@Schema({
  collection: 'menu_items',
  timestamps: { createdAt: 'created_at', updatedAt: 'updated_at' },
  strict: 'throw',
  versionKey: false,
})
export class MenuItem {
  declare _id: Types.ObjectId;

  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'Restaurant', required: true, immutable: true })
  declare restaurant_id: Types.ObjectId;

  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'MenuCategory', required: true })
  declare category_id: Types.ObjectId;

  @Prop({
    type: String,
    required: true,
    trim: true,
    validate: (value: unknown): boolean => hasCodePointLength(value, 1, MENU_LIMITS.itemName),
  })
  declare name: string;

  @Prop({
    type: String,
    default: null,
    validate: (value: unknown): boolean =>
      value === null || hasCodePointLength(value, 0, MENU_LIMITS.description),
  })
  declare description: string | null;

  @Prop({
    type: Number,
    required: true,
    min: 1,
    max: Number.MAX_SAFE_INTEGER,
    validate: Number.isSafeInteger,
  })
  declare base_price: number;

  @Prop({
    type: String,
    default: null,
    validate: (value: unknown): boolean => value === null || hasCodePointLength(value, 0, 2048),
  })
  declare image_url: string | null;

  @Prop({ type: String, default: null })
  declare image_public_id: string | null;

  @Prop({ type: Boolean, required: true, default: true })
  declare is_available: boolean;

  @Prop({
    type: Number,
    required: true,
    default: 0,
    min: 0,
    max: MENU_LIMITS.sortOrder,
    validate: Number.isSafeInteger,
  })
  declare sort_order: number;

  @Prop({ type: Date, default: null })
  declare deleted_at: Date | null;

  declare created_at: Date;
  declare updated_at: Date;
}

export const MenuItemSchema = SchemaFactory.createForClass(MenuItem);

MenuItemSchema.index({ restaurant_id: 1, category_id: 1, deleted_at: 1, sort_order: 1, _id: 1 });

export type MenuItemRecord = MenuItem;
