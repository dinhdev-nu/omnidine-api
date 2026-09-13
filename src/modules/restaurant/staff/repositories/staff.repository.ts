import { Injectable } from "@nestjs/common";
import { InjectModel } from "@nestjs/mongoose";
import { FilterQuery, Model, Types, UpdateQuery } from "mongoose";
import { BaseRepository, IBaseRepository } from "src/common/repositories/base.repository";
import { Order, OrderDocument } from "src/modules/order/schemas/order.schema";
import {
    Staff,
    StaffReadModel,
    StaffDocument,
    StaffPermissionKey,
    StaffPosition,
    StaffStatus,
} from "../schemas/staff.schema";

const ACTIVE_ORDER_STATUSES = [
    "pending",
    "confirmed",
    "preparing",
    "ready",
    "delivering",
];

export type StaffWithRestaurantReadModel = Omit<StaffReadModel, 'restaurant_id'> & {
    restaurant_id: { _id: Types.ObjectId; ownerId?: Types.ObjectId } | null;
};

export interface IStaffQueryFilters {
    status?: StaffStatus;
    position?: StaffPosition;
    page?: number;
    limit?: number;
}

export interface IStaffListResult {
    data: StaffReadModel[];
    total: number;
}

export interface IBaseUpdateStaffFields {
    full_name?: string;
    position?: StaffPosition;
    hire_date?: Date | string;
    phone?: string | null;
    email?: string | null;
    avatar_url?: string | null;
}

export interface IStaffRepository extends IBaseRepository<Staff> {
    findByRestaurantId(restaurantId: Types.ObjectId, filters?: IStaffQueryFilters): Promise<IStaffListResult>;
    findByIdInRestaurant(
        restaurantId: Types.ObjectId,
        staffId: Types.ObjectId,
    ): Promise<StaffReadModel | null>;
    findByEmployeeCodeInRestaurant(
        restaurantId: Types.ObjectId,
        employeeCode: string,
    ): Promise<StaffReadModel | null>;
    findByUserInRestaurant(
        restaurantId: Types.ObjectId,
        userId: Types.ObjectId,
        excludeStaffId?: Types.ObjectId,
    ): Promise<StaffReadModel | null>;
    findByIdWithRestaurant(staffId: Types.ObjectId): Promise<StaffWithRestaurantReadModel | null>;
    createOne(data: Partial<Staff>): Promise<StaffDocument>;
    updateFieldsInRestaurant(
        restaurantId: Types.ObjectId,
        staffId: Types.ObjectId,
        data: Partial<IBaseUpdateStaffFields>,
    ): Promise<StaffReadModel | null>;
    updateStaffStatus(
        restaurantId: Types.ObjectId,
        staffId: Types.ObjectId,
        status: StaffStatus,
    ): Promise<StaffReadModel | null>;
    updatePermissions(
        restaurantId: Types.ObjectId,
        staffId: Types.ObjectId,
        permissions: Record<StaffPermissionKey, boolean>,
    ): Promise<StaffReadModel | null>;
    linkUserAccount(
        restaurantId: Types.ObjectId,
        staffId: Types.ObjectId,
        userId: Types.ObjectId,
    ): Promise<StaffReadModel | null>;
    softDeleteInRestaurant(restaurantId: Types.ObjectId, staffId: Types.ObjectId): Promise<StaffReadModel | null>;
}

@Injectable()
export class StaffRepository
    extends BaseRepository<Staff>
    implements IStaffRepository
{
    constructor(
        @InjectModel(Staff.name)
        private readonly staffModel: Model<Staff>,
    ) {
        super(staffModel);
    }

    private baseQuery(restaurantId: Types.ObjectId): FilterQuery<Staff> {
        return {
            restaurant_id: restaurantId,
            deleted_at: null,
        };
    }

    async findByRestaurantId(
        restaurantId: Types.ObjectId,
        filters: IStaffQueryFilters = {},
    ): Promise<IStaffListResult> {
        const { page = 1, limit = 50 } = filters;
        const skip = (page - 1) * limit;

        const query: FilterQuery<Staff> = this.baseQuery(restaurantId);

        if (filters.status) query.status = filters.status;
        if (filters.position) query.position = filters.position;

        const [data, total] = await Promise.all([
            this.staffModel
                .find(query)
                .select("-__v")
                .sort({ position: 1, full_name: 1 })
                .skip(skip)
                .limit(limit)
                .lean()
                .exec(),
            this.staffModel.countDocuments(query).exec(),
        ]);

        return {
            data: data,
            total,
        };
    }

    async findByIdInRestaurant(
        restaurantId: Types.ObjectId,
        staffId: Types.ObjectId,
    ): Promise<StaffReadModel | null> {
        return this.staffModel
            .findOne({
                _id: staffId,
                restaurant_id: restaurantId,
                deleted_at: null,
            })
            .select("-__v")
            .lean<StaffReadModel | null>()
            .exec();
    }

    async findByEmployeeCodeInRestaurant(
        restaurantId: Types.ObjectId,
        employeeCode: string,
    ): Promise<StaffReadModel | null> {
        return this.staffModel
            .findOne({
                restaurant_id: restaurantId,
                employee_code: employeeCode,
                deleted_at: null,
            })
            .select("-__v")
            .lean<StaffReadModel | null>()
            .exec();
    }

    async findByUserInRestaurant(
        restaurantId: Types.ObjectId,
        userId: Types.ObjectId,
        excludeStaffId?: Types.ObjectId,
    ): Promise<StaffReadModel | null> {
        const query: FilterQuery<Staff> = {
            restaurant_id: restaurantId,
            user_id: userId,
            deleted_at: null,
        };

        if (excludeStaffId) {
            query._id = { $ne: excludeStaffId };
        }

        return this.staffModel
            .findOne(query)
            .lean<StaffReadModel | null>()
            .exec();
    }

    async findByIdWithRestaurant(staffId: Types.ObjectId): Promise<StaffWithRestaurantReadModel | null> {
        return this.staffModel
            .findById(staffId)
            .populate({
                path: "restaurant_id",
                select: "_id ownerId",
            })
            .lean<StaffWithRestaurantReadModel | null>()
            .exec();
    }

    async createOne(data: Partial<Staff>): Promise<StaffDocument> {
        return this.staffModel.create(data);
    }

    async updateFieldsInRestaurant(
        restaurantId: Types.ObjectId,
        staffId: Types.ObjectId,
        data: IBaseUpdateStaffFields,
    ): Promise<StaffReadModel | null> {
        const query: UpdateQuery<Staff> = {};

        if (data.full_name !== undefined) query.full_name = data.full_name;
        if (data.position !== undefined) query.position = data.position;
        if (data.hire_date !== undefined) query.hire_date = data.hire_date;
        if (data.phone !== undefined) query.phone = data.phone;
        if (data.email !== undefined) query.email = data.email;
        if (data.avatar_url !== undefined) query.avatar_url = data.avatar_url;

        if (Object.keys(query).length === 0) {
            return null;
        }
        
        return this.staffModel
            .findOneAndUpdate(
                {
                    _id: staffId,
                    restaurant_id: restaurantId,
                    deleted_at: null,
                },
                {
                    $set: data,
                },
                { new: true },
            )
            .select("-__v")
            .lean<StaffReadModel | null>()
            .exec();
    }

    async updateStaffStatus(
        restaurantId: Types.ObjectId,
        staffId: Types.ObjectId,
        status: StaffStatus,
    ): Promise<StaffReadModel | null> {
        return this.staffModel
            .findOneAndUpdate(
                {
                    _id: staffId,
                    restaurant_id: restaurantId,
                    deleted_at: null,
                },
                {
                    $set: {
                        status,
                    },
                },
                { new: true },
            )
            .select("-__v")
            .lean<StaffReadModel | null>()
            .exec();
    }

    async updatePermissions(
        restaurantId: Types.ObjectId,
        staffId: Types.ObjectId,
        permissions: Record<StaffPermissionKey, boolean>,
    ): Promise<StaffReadModel | null> {
        return this.staffModel
            .findOneAndUpdate(
                {
                    _id: staffId,
                    restaurant_id: restaurantId,
                    deleted_at: null,
                },
                {
                    $set: {
                        permissions: permissions,
                    },
                },
                { new: true },
            )
            .select("-__v")
            .lean<StaffReadModel | null>()
            .exec();
    }

    async linkUserAccount(
        restaurantId: Types.ObjectId,
        staffId: Types.ObjectId,
        userId: Types.ObjectId,
    ): Promise<StaffReadModel | null> {
        return this.staffModel
            .findOneAndUpdate(
                {
                    _id: staffId,
                    restaurant_id: restaurantId,
                    deleted_at: null,
                },
                {
                    $set: {
                        user_id: userId,
                    },
                },
                { new: true },
            )
            .select("-__v")
            .lean<StaffReadModel | null>()
            .exec();
    }

    async softDeleteInRestaurant(
        restaurantId: Types.ObjectId,
        staffId: Types.ObjectId,
    ): Promise<StaffReadModel | null> {
        return this.staffModel
            .findOneAndUpdate(
                {
                    _id: staffId,
                    restaurant_id: restaurantId,
                    deleted_at: null,
                },
                {
                    $set: {
                        deleted_at: new Date(),
                        status: StaffStatus.TERMINATED,
                    },
                },
                { new: true },
            )
            .select("-__v")
            .lean<StaffReadModel | null>()
            .exec();
    }

}
