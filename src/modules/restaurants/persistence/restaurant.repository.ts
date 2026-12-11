import { Injectable } from '@nestjs/common';
import type { OnModuleInit } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import type { ClientSession, FilterQuery } from 'mongoose';
import type { HoursSlot } from '../domain/operating-hours';
import type { PlatformStatus } from '../restaurant.constants';
import { Restaurant } from './restaurant.schema';
import type { RestaurantRecord } from './restaurant.schema';

export interface RestaurantProfileChanges {
  name?: string;
  address?: string;
  city?: string;
  phone?: string | null;
  description?: string | null;
  operatingHours?: HoursSlot[] | null;
  taxRate?: number;
  serviceChargeRate?: number;
}

export interface RestaurantRecordsPage {
  records: RestaurantRecord[];
  total: number;
}

export type RestaurantImageRecord = RestaurantRecord & { logo_public_id: string | null };

@Injectable()
export class RestaurantRepository implements OnModuleInit {
  constructor(@InjectModel(Restaurant.name) private readonly restaurants: Model<Restaurant>) {}

  async onModuleInit(): Promise<void> {
    await this.restaurants.init();
  }

  async findById(id: Types.ObjectId, session?: ClientSession): Promise<RestaurantRecord | null> {
    return this.restaurants
      .findById(id)
      .session(session ?? null)
      .lean<RestaurantRecord>()
      .exec();
  }

  async findByIds(
    ids: readonly Types.ObjectId[],
    session?: ClientSession,
  ): Promise<RestaurantRecord[]> {
    return this.restaurants
      .find({ _id: { $in: ids } })
      .session(session ?? null)
      .lean<RestaurantRecord[]>()
      .exec();
  }

  async findBySlug(slug: string, session?: ClientSession): Promise<RestaurantRecord | null> {
    return this.restaurants
      .findOne({ slug })
      .session(session ?? null)
      .lean<RestaurantRecord>()
      .exec();
  }

  async findOwned(
    id: Types.ObjectId,
    ownerId: Types.ObjectId,
    session?: ClientSession,
  ): Promise<RestaurantRecord | null> {
    return this.restaurants
      .findOne({ _id: id, owner_id: ownerId })
      .session(session ?? null)
      .lean<RestaurantRecord>()
      .exec();
  }

  async findOwnedWithImage(
    id: Types.ObjectId,
    ownerId: Types.ObjectId,
    session?: ClientSession,
  ): Promise<RestaurantImageRecord | null> {
    return this.restaurants
      .findOne({ _id: id, owner_id: ownerId })
      .select('+logo_public_id')
      .session(session ?? null)
      .lean<RestaurantImageRecord>()
      .exec();
  }

  async createOwned(input: {
    ownerId: Types.ObjectId;
    name: string;
    slug: string;
    address: string;
    city: string;
    phone?: string | null;
    description?: string | null;
  }): Promise<RestaurantRecord> {
    const document = await this.restaurants.create({
      owner_id: input.ownerId,
      name: input.name,
      slug: input.slug,
      address: input.address,
      city: input.city,
      phone: input.phone ?? null,
      description: input.description ?? null,
    });
    const record = await this.findById(document._id);
    if (!record) throw new Error('Created restaurant is unavailable.');
    return record;
  }

  async listOwned(
    ownerId: Types.ObjectId,
    page: number,
    limit: number,
    archived: 'exclude' | 'only' | 'all',
  ): Promise<RestaurantRecordsPage> {
    const filter: FilterQuery<Restaurant> = { owner_id: ownerId };
    if (archived === 'exclude') filter.deleted_at = null;
    if (archived === 'only') filter.deleted_at = { $ne: null };
    return this.list(filter, page, limit);
  }

  async listForAdmin(query: {
    page: number;
    limit: number;
    platformStatus?: PlatformStatus;
    ownerId?: Types.ObjectId;
    search?: string;
  }): Promise<RestaurantRecordsPage> {
    const filter: FilterQuery<Restaurant> = {};
    if (query.platformStatus !== undefined) filter.platform_status = query.platformStatus;
    if (query.ownerId !== undefined) filter.owner_id = query.ownerId;
    if (query.search) {
      const search = query.search.replace(/[\\^$.*+?()[\]{}|]/gu, '\\$&');
      filter.$or = [
        { name: { $regex: search, $options: 'i' } },
        { slug: { $regex: search, $options: 'i' } },
      ];
    }
    return this.list(filter, query.page, query.limit);
  }

  async setPlatformStatusByAdmin(
    id: Types.ObjectId,
    status: PlatformStatus,
    reason: string,
    actorId: Types.ObjectId,
    now: Date,
  ): Promise<RestaurantRecord | null> {
    return this.restaurants
      .findOneAndUpdate(
        { _id: id },
        {
          $set: {
            platform_status: status,
            platform_status_reason: reason,
            platform_status_changed_by_user_id: actorId,
            platform_status_changed_at: now,
          },
        },
        { new: true, runValidators: true },
      )
      .lean<RestaurantRecord>()
      .exec();
  }

  async replaceImageOwnedActive(
    id: Types.ObjectId,
    ownerId: Types.ObjectId,
    image: {
      expectedUrl: string | null;
      expectedPublicId: string | null;
      url: string;
      publicId: string;
    },
    session: ClientSession,
  ): Promise<RestaurantRecord | null> {
    return this.restaurants
      .findOneAndUpdate(
        {
          _id: id,
          owner_id: ownerId,
          deleted_at: null,
          logo_url: image.expectedUrl,
          logo_public_id: image.expectedPublicId,
        },
        { $set: { logo_url: image.url, logo_public_id: image.publicId } },
        { new: true, runValidators: true, session },
      )
      .lean<RestaurantRecord>()
      .exec();
  }

  async listWorkspaces(
    userId: Types.ObjectId,
    memberRestaurantIds: readonly Types.ObjectId[],
    page: number,
    limit: number,
  ): Promise<RestaurantRecordsPage> {
    return this.list(
      {
        deleted_at: null,
        $or: [{ owner_id: userId }, { _id: { $in: memberRestaurantIds } }],
      },
      page,
      limit,
    );
  }

  async patchOwnedActive(
    id: Types.ObjectId,
    ownerId: Types.ObjectId,
    changes: RestaurantProfileChanges,
  ): Promise<RestaurantRecord | null> {
    const fields: Partial<
      Pick<
        Restaurant,
        | 'name'
        | 'address'
        | 'city'
        | 'phone'
        | 'description'
        | 'operating_hours'
        | 'tax_rate'
        | 'service_charge_rate'
      >
    > = {};
    if (changes.name !== undefined) fields.name = changes.name;
    if (changes.address !== undefined) fields.address = changes.address;
    if (changes.city !== undefined) fields.city = changes.city;
    if (changes.phone !== undefined) fields.phone = changes.phone;
    if (changes.description !== undefined) fields.description = changes.description;
    if (changes.operatingHours !== undefined) fields.operating_hours = changes.operatingHours;
    if (changes.taxRate !== undefined) fields.tax_rate = changes.taxRate;
    if (changes.serviceChargeRate !== undefined)
      fields.service_charge_rate = changes.serviceChargeRate;
    return this.restaurants
      .findOneAndUpdate(
        { _id: id, owner_id: ownerId, deleted_at: null },
        { $set: fields },
        { new: true, runValidators: true },
      )
      .lean<RestaurantRecord>()
      .exec();
  }

  async setPublicationOwnedActive(
    id: Types.ObjectId,
    ownerId: Types.ObjectId,
    isPublished: boolean,
  ): Promise<RestaurantRecord | null> {
    return this.restaurants
      .findOneAndUpdate(
        { _id: id, owner_id: ownerId, deleted_at: null },
        { $set: { is_published: isPublished } },
        { new: true, runValidators: true },
      )
      .lean<RestaurantRecord>()
      .exec();
  }

  async setReceivingOwnedActive(
    id: Types.ObjectId,
    ownerId: Types.ObjectId,
    acceptsOrders: boolean,
  ): Promise<RestaurantRecord | null> {
    return this.restaurants
      .findOneAndUpdate(
        { _id: id, owner_id: ownerId, deleted_at: null },
        { $set: { accepts_orders: acceptsOrders } },
        { new: true, runValidators: true },
      )
      .lean<RestaurantRecord>()
      .exec();
  }

  async touchActive(id: Types.ObjectId, session: ClientSession): Promise<boolean> {
    const result = await this.restaurants
      .updateOne(
        { _id: id, deleted_at: null },
        { $inc: { __v: 1 } },
        { session, timestamps: false },
      )
      .exec();
    return result.matchedCount === 1;
  }

  async archiveOwnedActive(
    id: Types.ObjectId,
    ownerId: Types.ObjectId,
    now: Date,
    session: ClientSession,
  ): Promise<RestaurantRecord | null> {
    return this.restaurants
      .findOneAndUpdate(
        { _id: id, owner_id: ownerId, deleted_at: null },
        { $set: { deleted_at: now, is_published: false, accepts_orders: false }, $inc: { __v: 1 } },
        { new: true, session },
      )
      .lean<RestaurantRecord>()
      .exec();
  }

  private async list(
    filter: FilterQuery<Restaurant>,
    page: number,
    limit: number,
  ): Promise<RestaurantRecordsPage> {
    const offset = (page - 1) * limit;
    const [records, total] = await Promise.all([
      Number.isSafeInteger(offset)
        ? this.restaurants
            .find(filter)
            .sort({ created_at: -1, _id: -1 })
            .skip(offset)
            .limit(limit)
            .lean<RestaurantRecord[]>()
            .exec()
        : Promise.resolve([]),
      this.restaurants.countDocuments(filter).exec(),
    ]);
    return { records, total };
  }
}
