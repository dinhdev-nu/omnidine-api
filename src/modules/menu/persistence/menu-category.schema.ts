import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Schema as MongooseSchema, Types } from 'mongoose';
import { hasCodePointLength } from 'src/infrastructure/validation/code-point-length';
import { MENU_LIMITS } from '../menu.constants';

@Schema({
  collection: 'menu_categories',
  timestamps: { createdAt: 'created_at', updatedAt: 'updated_at' },
  strict: 'throw',
})
export class MenuCategory {
  declare _id: Types.ObjectId;
  declare __v: number;

  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'Restaurant', required: true, immutable: true })
  declare restaurant_id: Types.ObjectId;

  @Prop({
    type: String,
    required: true,
    trim: true,
    validate: (value: unknown): boolean => hasCodePointLength(value, 1, MENU_LIMITS.categoryName),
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
    default: 0,
    min: 0,
    max: MENU_LIMITS.sortOrder,
    validate: Number.isSafeInteger,
  })
  declare sort_order: number;

  @Prop({ type: Boolean, required: true, default: true })
  declare is_active: boolean;

  declare created_at: Date;
  declare updated_at: Date;
}

export const MenuCategorySchema = SchemaFactory.createForClass(MenuCategory);

MenuCategorySchema.index({ restaurant_id: 1, is_active: 1, sort_order: 1, _id: 1 });

export type MenuCategoryRecord = MenuCategory;
