import { Injectable } from '@nestjs/common';
import type { OnModuleInit } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import type { ClientSession } from 'mongoose';
import { MenuItem } from './menu-item.schema';

@Injectable()
export class MenuItemRepository implements OnModuleInit {
  constructor(@InjectModel(MenuItem.name) private readonly items: Model<MenuItem>) {}

  async onModuleInit(): Promise<void> {
    await this.items.init();
  }

  async hasSaleableItems(restaurantId: Types.ObjectId, session?: ClientSession): Promise<boolean> {
    const matches = await this.items
      .aggregate<{ _id: Types.ObjectId }>([
        {
          $match: {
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
            as: 'category',
          },
        },
        { $match: { 'category.0': { $exists: true } } },
        { $limit: 1 },
        { $project: { _id: 1 } },
      ])
      .session(session ?? null)
      .exec();
    return matches.length > 0;
  }
}
