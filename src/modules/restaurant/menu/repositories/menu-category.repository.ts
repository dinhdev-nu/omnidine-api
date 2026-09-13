import { Injectable } from "@nestjs/common";
import { InjectModel } from "@nestjs/mongoose";
import { FilterQuery, Model, Types, UpdateQuery } from "mongoose";
import { BaseRepository, IBaseRepository } from "src/common/repositories/base.repository";
import {
    MenuCategory,
    MenuCategoryReadModel, MenuCategoryDocument,
} from "../schemas/menu-category.schema";

interface IOptions {
    includeInactive?: boolean;
    includeBaseUpdate: IUpdateMenuCategory;
}

export interface IUpdateMenuCategory extends Partial<MenuCategory> {}

export interface IMenuCategoryRepository extends IBaseRepository<MenuCategory> {
    countActiveByRestaurant(restaurantId: Types.ObjectId): Promise<number>;
    listByRestaurant(
        restaurantId: Types.ObjectId,
    ): Promise<MenuCategoryReadModel[]>;
    listIdsByRestaurant(restaurantId: Types.ObjectId): Promise<Types.ObjectId[]>;
    findByIdInRestaurant(
        restaurantId: Types.ObjectId,
        categoryId: Types.ObjectId,
    ): Promise<MenuCategoryReadModel | null>;
    getMaxSortOrderByRestaurant(restaurantId: Types.ObjectId): Promise<number>;
    createOne(data: Partial<MenuCategory>): Promise<MenuCategoryDocument>;
    updateInRestaurant(
        restaurantId: Types.ObjectId,
        categoryId: Types.ObjectId,
        data: IUpdateMenuCategory,
    ): Promise<MenuCategoryReadModel | null>;
    toggleActive(
        restaurantId: Types.ObjectId,
        categoryId: Types.ObjectId,
        isActive: boolean,
    ): Promise<MenuCategoryReadModel | null>;
    bulkReorder(
        restaurantId: Types.ObjectId,
        orderedCategoryIds: Types.ObjectId[],
    ): Promise<void>;
    deleteInRestaurant(
        restaurantId: Types.ObjectId,
        categoryId: Types.ObjectId,
    ): Promise<boolean>;
}

@Injectable()
export class MenuCategoryRepository
    extends BaseRepository<MenuCategory>
    implements IMenuCategoryRepository
{
    constructor(
        @InjectModel(MenuCategory.name)
        private readonly menuCategoryModel: Model<MenuCategory>,
    ) {
        super(menuCategoryModel);
    }

    async countActiveByRestaurant(restaurantId: Types.ObjectId): Promise<number> {
        return this.menuCategoryModel.countDocuments({
            restaurant_id: restaurantId,
            is_active: true,
        }).exec();
    }

    async listByRestaurant(restaurantId: Types.ObjectId): Promise<MenuCategoryReadModel[]> {
        return this.menuCategoryModel
            .find({ restaurant_id: restaurantId })
            .sort({ sort_order: 1, created_at: 1 })
            .lean<MenuCategoryReadModel[]>()
            .exec();
    }

    async listIdsByRestaurant(restaurantId: Types.ObjectId): Promise<Types.ObjectId[]> {
        const docs = await this.menuCategoryModel
            .find({ restaurant_id: restaurantId })
            .select("_id")
            .sort({ sort_order: 1, created_at: 1 })
            .lean<Pick<MenuCategoryReadModel, '_id'>[]>()
            .exec();

        return docs.map((doc) => doc._id);
    }

    async findByIdInRestaurant(
        restaurantId: Types.ObjectId,
        categoryId: Types.ObjectId,
    ): Promise<MenuCategoryReadModel | null> {
        return this.menuCategoryModel
            .findOne({
                _id: categoryId,
                restaurant_id: restaurantId,
            })
            .lean<MenuCategoryReadModel | null>()
            .exec();
    }

    async getMaxSortOrderByRestaurant(restaurantId: Types.ObjectId): Promise<number> {
        const doc = await this.menuCategoryModel
            .findOne({
                restaurant_id: restaurantId,
            })
            .select("sort_order")
            .sort({ sort_order: -1 })
            .lean<Pick<MenuCategoryReadModel, 'sort_order'> | null>().exec();

        return doc?.sort_order ?? -1;
    }

    async createOne(data: Partial<MenuCategory>): Promise<MenuCategoryDocument> {
        return this.menuCategoryModel.create(data);
    }

    async updateInRestaurant(
        restaurantId: Types.ObjectId,
        categoryId: Types.ObjectId,
        data: IUpdateMenuCategory,
    ): Promise<MenuCategoryReadModel | null> {
        return this.menuCategoryModel
            .findOneAndUpdate(
                {
                    _id: categoryId,
                    restaurant_id: restaurantId,
                },
                {
                    $set: data,
                },
                {
                    new: true,
                },
            )
            .lean<MenuCategoryReadModel | null>()
            .exec();
    }

    async toggleActive(
        restaurantId: Types.ObjectId,
        categoryId: Types.ObjectId,
        isActive: boolean,
    ): Promise<MenuCategoryReadModel | null> {
        return this.menuCategoryModel
            .findOneAndUpdate(
                {
                    _id: categoryId,
                    restaurant_id: restaurantId,
                },
                {
                    $set: {
                        is_active: isActive,
                    },
                },
                {
                    new: true,
                },
            )
            .lean<MenuCategoryReadModel | null>()
            .exec();
    }

    async bulkReorder(
        restaurantId: Types.ObjectId,
        orderedCategoryIds: Types.ObjectId[],
    ): Promise<void> {
        if (!orderedCategoryIds.length) return;

        await this.menuCategoryModel.bulkWrite(
            orderedCategoryIds.map((categoryId, index) => ({
                updateOne: {
                    filter: {
                        _id: categoryId,
                        restaurant_id: restaurantId,
                    },
                    update: {
                        $set: {
                            sort_order: index,
                        },
                    },
                },
            })),
        );
    }

    async deleteInRestaurant(
        restaurantId: Types.ObjectId,
        categoryId: Types.ObjectId,
    ): Promise<boolean> {
        const result = await this.menuCategoryModel.deleteOne({
            _id: categoryId,
            restaurant_id: restaurantId,
        }).exec();

        return result.deletedCount > 0;
    }
}
