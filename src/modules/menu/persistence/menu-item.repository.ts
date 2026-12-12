import { Injectable } from '@nestjs/common';
import type { OnModuleInit } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import type { ClientSession, FilterQuery, PipelineStage } from 'mongoose';
import type { MenuArchivedFilter } from '../menu.constants';
import { MenuItem } from './menu-item.schema';
import type { MenuItemRecord } from './menu-item.schema';

export interface MenuItemChanges {
  categoryId?: Types.ObjectId;
  name?: string;
  description?: string | null;
  basePrice?: number;
  sortOrder?: number;
  isAvailable?: boolean;
}

@Injectable()
export class MenuItemRepository implements OnModuleInit {
  constructor(@InjectModel(MenuItem.name) private readonly items: Model<MenuItem>) {}

  async onModuleInit(): Promise<void> {
    await this.items.init();
  }

  async findByIdInRestaurant(
    id: Types.ObjectId,
    restaurantId: Types.ObjectId,
    session?: ClientSession,
  ): Promise<MenuItemRecord | null> {
    return this.items
      .findOne({ _id: id, restaurant_id: restaurantId })
      .session(session ?? null)
      .lean<MenuItemRecord>()
      .exec();
  }

  async listInRestaurant(
    restaurantId: Types.ObjectId,
    input: {
      page: number;
      limit: number;
      archived: MenuArchivedFilter;
      categoryId?: Types.ObjectId;
      isAvailable?: boolean;
      query?: string;
    },
  ): Promise<{ records: MenuItemRecord[]; total: number }> {
    const filter: FilterQuery<MenuItem> = { restaurant_id: restaurantId };
    if (input.archived === 'exclude') filter.deleted_at = null;
    if (input.archived === 'only') filter.deleted_at = { $ne: null };
    if (input.categoryId !== undefined) filter.category_id = input.categoryId;
    if (input.isAvailable !== undefined) filter.is_available = input.isAvailable;
    if (input.query !== undefined) {
      const escaped = input.query.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
      filter.name = { $regex: escaped, $options: 'i' };
    }
    const skip = (input.page - 1) * input.limit;
    const [records, total] = await Promise.all([
      Number.isSafeInteger(skip)
        ? this.items
            .find(filter)
            .sort({ sort_order: 1, _id: 1 })
            .skip(skip)
            .limit(input.limit)
            .lean<MenuItemRecord[]>()
            .exec()
        : Promise.resolve([]),
      this.items.countDocuments(filter).exec(),
    ]);
    return { records, total };
  }

  async replaceImageInRestaurant(
    id: Types.ObjectId,
    restaurantId: Types.ObjectId,
    image: {
      expectedUrl: string | null;
      expectedPublicId: string | null;
      url: string;
      publicId: string;
    },
    session: ClientSession,
  ): Promise<MenuItemRecord | null> {
    return this.items
      .findOneAndUpdate(
        {
          _id: id,
          restaurant_id: restaurantId,
          deleted_at: null,
          image_url: image.expectedUrl,
          image_public_id: image.expectedPublicId,
        },
        { $set: { image_url: image.url, image_public_id: image.publicId } },
        { new: true, runValidators: true, session },
      )
      .lean<MenuItemRecord>()
      .exec();
  }

  async listPublicInCategories(
    restaurantId: Types.ObjectId,
    categoryIds: readonly Types.ObjectId[],
  ): Promise<MenuItemRecord[]> {
    return this.items
      .find({ restaurant_id: restaurantId, category_id: { $in: categoryIds }, deleted_at: null })
      .sort({ sort_order: 1, _id: 1 })
      .lean<MenuItemRecord[]>()
      .exec();
  }

  async hasUnarchivedInCategory(
    restaurantId: Types.ObjectId,
    categoryId: Types.ObjectId,
    session: ClientSession,
  ): Promise<boolean> {
    return (
      (await this.items
        .exists({ restaurant_id: restaurantId, category_id: categoryId, deleted_at: null })
        .session(session)
        .exec()) !== null
    );
  }

  async create(
    input: MenuItemChanges & {
      restaurantId: Types.ObjectId;
      categoryId: Types.ObjectId;
      name: string;
      basePrice: number;
    },
    session: ClientSession,
  ): Promise<MenuItemRecord> {
    const [item] = await this.items.create(
      [
        {
          restaurant_id: input.restaurantId,
          category_id: input.categoryId,
          name: input.name,
          description: input.description,
          base_price: input.basePrice,
          sort_order: input.sortOrder,
          is_available: input.isAvailable,
        },
      ],
      { session },
    );
    if (!item) throw new Error('Created menu item is unavailable.');
    return item.toObject<MenuItemRecord>();
  }

  async updateInRestaurant(
    id: Types.ObjectId,
    restaurantId: Types.ObjectId,
    input: MenuItemChanges,
    session: ClientSession,
  ): Promise<MenuItemRecord | null> {
    const fields: Partial<
      Pick<
        MenuItem,
        'category_id' | 'name' | 'description' | 'base_price' | 'sort_order' | 'is_available'
      >
    > = {};
    if (input.categoryId !== undefined) fields.category_id = input.categoryId;
    if (input.name !== undefined) fields.name = input.name;
    if (input.description !== undefined) fields.description = input.description;
    if (input.basePrice !== undefined) fields.base_price = input.basePrice;
    if (input.sortOrder !== undefined) fields.sort_order = input.sortOrder;
    if (input.isAvailable !== undefined) fields.is_available = input.isAvailable;
    return this.items
      .findOneAndUpdate(
        { _id: id, restaurant_id: restaurantId, deleted_at: null },
        { $set: fields },
        { new: true, runValidators: true, session },
      )
      .lean<MenuItemRecord>()
      .exec();
  }

  async archiveInRestaurant(
    id: Types.ObjectId,
    restaurantId: Types.ObjectId,
    now: Date,
    session: ClientSession,
  ): Promise<MenuItemRecord | null> {
    return this.items
      .findOneAndUpdate(
        { _id: id, restaurant_id: restaurantId, deleted_at: null },
        { $set: { deleted_at: now } },
        { new: true, session },
      )
      .lean<MenuItemRecord>()
      .exec();
  }

  async hasSaleableItems(restaurantId: Types.ObjectId, session?: ClientSession): Promise<boolean> {
    const matches = await this.items
      .aggregate<{ _id: Types.ObjectId }>([
        ...this.saleablePipeline(restaurantId),
        { $limit: 1 },
        { $project: { _id: 1 } },
      ])
      .session(session ?? null)
      .exec();
    return matches.length > 0;
  }

  async findSaleableByIds(
    restaurantId: Types.ObjectId,
    ids: readonly Types.ObjectId[],
    session: ClientSession,
  ): Promise<MenuItemRecord[]> {
    if (ids.length === 0) return [];
    return this.items
      .aggregate<MenuItemRecord>(this.saleablePipeline(restaurantId, ids))
      .session(session)
      .exec();
  }

  // The saleable query is already scoped. Only look up missing IDs to distinguish an
  // unavailable item from a reference outside this restaurant.
  async findOrderItemsInRestaurant(
    restaurantId: Types.ObjectId,
    ids: readonly Types.ObjectId[],
    session: ClientSession,
  ): Promise<MenuItemRecord[] | null> {
    const saleable = await this.findSaleableByIds(restaurantId, ids, session);
    const expected = new Set(ids.map((id) => id.toHexString())).size;
    if (saleable.length === expected) return saleable;
    const scoped = await this.items
      .countDocuments({ restaurant_id: restaurantId, _id: { $in: ids } })
      .session(session)
      .exec();
    return scoped === expected ? saleable : null;
  }

  private saleablePipeline(
    restaurantId: Types.ObjectId,
    ids?: readonly Types.ObjectId[],
  ): PipelineStage[] {
    return [
      {
        $match: {
          ...(ids === undefined ? {} : { _id: { $in: ids } }),
          restaurant_id: restaurantId,
          deleted_at: null,
          is_available: true,
          base_price: { $gt: 0, $lte: Number.MAX_SAFE_INTEGER },
          $expr: { $eq: [{ $mod: ['$base_price', 1] }, 0] },
        },
      },
      {
        $lookup: {
          from: 'menu_categories',
          let: { categoryId: '$category_id', restaurantId: '$restaurant_id' },
          pipeline: [
            {
              $match: {
                $expr: {
                  $and: [
                    { $eq: ['$_id', '$$categoryId'] },
                    { $eq: ['$restaurant_id', '$$restaurantId'] },
                    { $eq: ['$is_active', true] },
                  ],
                },
              },
            },
            { $project: { _id: 1 } },
          ],
          as: 'saleable_category',
        },
      },
      { $match: { 'saleable_category.0': { $exists: true } } },
      { $project: { saleable_category: 0 } },
    ];
  }
}
