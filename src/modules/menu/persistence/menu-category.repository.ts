import { Injectable } from '@nestjs/common';
import type { OnModuleInit } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import type { ClientSession, FilterQuery } from 'mongoose';
import { MenuCategory } from './menu-category.schema';
import type { MenuCategoryRecord } from './menu-category.schema';

export interface CategoryChanges {
  name?: string;
  description?: string | null;
  sortOrder?: number;
  isActive?: boolean;
}

@Injectable()
export class MenuCategoryRepository implements OnModuleInit {
  constructor(@InjectModel(MenuCategory.name) private readonly categories: Model<MenuCategory>) {}

  async onModuleInit(): Promise<void> {
    await this.categories.init();
  }

  async findByIdInRestaurant(
    id: Types.ObjectId,
    restaurantId: Types.ObjectId,
    session?: ClientSession,
  ): Promise<MenuCategoryRecord | null> {
    return this.categories
      .findOne({ _id: id, restaurant_id: restaurantId })
      .session(session ?? null)
      .lean<MenuCategoryRecord>()
      .exec();
  }

  async listInRestaurant(
    restaurantId: Types.ObjectId,
    input: { page: number; limit: number; isActive?: boolean },
  ): Promise<{ records: MenuCategoryRecord[]; total: number }> {
    const filter: FilterQuery<MenuCategory> = {
      restaurant_id: restaurantId,
      ...(input.isActive === undefined ? {} : { is_active: input.isActive }),
    };
    const skip = (input.page - 1) * input.limit;
    const [records, total] = await Promise.all([
      Number.isSafeInteger(skip)
        ? this.categories
            .find(filter)
            .sort({ sort_order: 1, _id: 1 })
            .skip(skip)
            .limit(input.limit)
            .lean<MenuCategoryRecord[]>()
            .exec()
        : Promise.resolve([]),
      this.categories.countDocuments(filter).exec(),
    ]);
    return { records, total };
  }

  async listActiveInRestaurant(restaurantId: Types.ObjectId): Promise<MenuCategoryRecord[]> {
    return this.categories
      .find({ restaurant_id: restaurantId, is_active: true })
      .sort({ sort_order: 1, _id: 1 })
      .lean<MenuCategoryRecord[]>()
      .exec();
  }

  async create(
    input: CategoryChanges & { restaurantId: Types.ObjectId; name: string },
    session: ClientSession,
  ): Promise<MenuCategoryRecord> {
    const [category] = await this.categories.create(
      [
        {
          restaurant_id: input.restaurantId,
          name: input.name,
          description: input.description,
          sort_order: input.sortOrder,
          is_active: input.isActive,
        },
      ],
      { session },
    );
    if (!category) throw new Error('Created category is unavailable.');
    return category.toObject<MenuCategoryRecord>();
  }

  async updateInRestaurant(
    id: Types.ObjectId,
    restaurantId: Types.ObjectId,
    input: CategoryChanges,
    session: ClientSession,
  ): Promise<MenuCategoryRecord | null> {
    const fields: Partial<Pick<MenuCategory, 'name' | 'description' | 'sort_order' | 'is_active'>> =
      {};
    if (input.name !== undefined) fields.name = input.name;
    if (input.description !== undefined) fields.description = input.description;
    if (input.sortOrder !== undefined) fields.sort_order = input.sortOrder;
    if (input.isActive !== undefined) fields.is_active = input.isActive;
    return this.categories
      .findOneAndUpdate(
        { _id: id, restaurant_id: restaurantId },
        { $set: fields, $inc: { __v: 1 } },
        { new: true, runValidators: true, session },
      )
      .lean<MenuCategoryRecord>()
      .exec();
  }

  async touchInRestaurant(
    id: Types.ObjectId,
    restaurantId: Types.ObjectId,
    session: ClientSession,
  ): Promise<boolean> {
    const result = await this.categories
      .updateOne(
        { _id: id, restaurant_id: restaurantId },
        { $inc: { __v: 1 } },
        { session, timestamps: false },
      )
      .exec();
    return result.matchedCount === 1;
  }

  async deleteInRestaurant(
    id: Types.ObjectId,
    restaurantId: Types.ObjectId,
    session: ClientSession,
  ): Promise<boolean> {
    const result = await this.categories
      .deleteOne({ _id: id, restaurant_id: restaurantId }, { session })
      .exec();
    return result.deletedCount === 1;
  }
}
