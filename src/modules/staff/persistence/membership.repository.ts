import { Injectable } from '@nestjs/common';
import type { OnModuleInit } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import type { ClientSession, FilterQuery } from 'mongoose';
import type {
  InvitationAction,
  MembershipStatus,
  OwnerMembershipStatus,
} from '../membership.constants';
import { Membership } from './membership.schema';
import type { MembershipRecord } from './membership.schema';

@Injectable()
export class MembershipRepository implements OnModuleInit {
  constructor(@InjectModel(Membership.name) private readonly memberships: Model<Membership>) {}

  async onModuleInit(): Promise<void> {
    await this.memberships.init();
  }

  async findById(id: Types.ObjectId, session?: ClientSession): Promise<MembershipRecord | null> {
    return this.memberships
      .findById(id)
      .session(session ?? null)
      .lean<MembershipRecord>()
      .exec();
  }

  async findByIdInRestaurant(
    id: Types.ObjectId,
    restaurantId: Types.ObjectId,
    session?: ClientSession,
  ): Promise<MembershipRecord | null> {
    return this.memberships
      .findOne({ _id: id, restaurant_id: restaurantId })
      .session(session ?? null)
      .lean<MembershipRecord>()
      .exec();
  }

  async findByRestaurantAndUser(
    restaurantId: Types.ObjectId,
    userId: Types.ObjectId,
    session?: ClientSession,
  ): Promise<MembershipRecord | null> {
    return this.memberships
      .findOne({ restaurant_id: restaurantId, user_id: userId })
      .session(session ?? null)
      .lean<MembershipRecord>()
      .exec();
  }

  async findActiveByRestaurantAndUser(
    restaurantId: Types.ObjectId,
    userId: Types.ObjectId,
    session?: ClientSession,
  ): Promise<MembershipRecord | null> {
    return this.memberships
      .findOne({
        restaurant_id: restaurantId,
        user_id: userId,
        status: 'active',
        accepted_at: { $ne: null },
      })
      .session(session ?? null)
      .lean<MembershipRecord>()
      .exec();
  }

  async findActiveForUser(
    userId: Types.ObjectId,
    session?: ClientSession,
  ): Promise<MembershipRecord[]> {
    return this.memberships
      .find({ user_id: userId, status: 'active', accepted_at: { $ne: null } })
      .session(session ?? null)
      .lean<MembershipRecord[]>()
      .exec();
  }

  async listInRestaurant(
    restaurantId: Types.ObjectId,
    input: { page: number; limit: number; status?: MembershipStatus },
  ): Promise<{ records: MembershipRecord[]; total: number }> {
    return this.page(
      {
        restaurant_id: restaurantId,
        ...(input.status === undefined ? {} : { status: input.status }),
      },
      input.page,
      input.limit,
    );
  }

  async listPendingInvitationsForUser(
    userId: Types.ObjectId,
    input: { page: number; limit: number },
  ): Promise<{ records: MembershipRecord[]; total: number }> {
    return this.page({ user_id: userId, status: 'pending' }, input.page, input.limit);
  }

  async createPending(
    input: {
      restaurantId: Types.ObjectId;
      userId: Types.ObjectId;
      actorId: Types.ObjectId;
      now: Date;
    },
    session: ClientSession,
  ): Promise<MembershipRecord> {
    const [membership] = await this.memberships.create(
      [
        {
          restaurant_id: input.restaurantId,
          user_id: input.userId,
          status: 'pending',
          invited_at: input.now,
          status_changed_by_user_id: input.actorId,
        },
      ],
      { session },
    );
    if (!membership) throw new Error('Created membership is unavailable.');
    return membership.toObject<MembershipRecord>();
  }

  async reinviteIfVersion(
    id: Types.ObjectId,
    restaurantId: Types.ObjectId,
    expectedVersion: number,
    actorId: Types.ObjectId,
    now: Date,
    session: ClientSession,
  ): Promise<MembershipRecord | null> {
    return this.memberships
      .findOneAndUpdate(
        {
          _id: id,
          restaurant_id: restaurantId,
          __v: expectedVersion,
          status: { $in: ['inactive', 'declined'] },
          accepted_at: null,
        },
        {
          $set: {
            status: 'pending',
            invited_at: now,
            accepted_at: null,
            responded_at: null,
            status_changed_by_user_id: actorId,
          },
          $inc: { __v: 1 },
        },
        { new: true, session, runValidators: true },
      )
      .lean<MembershipRecord>()
      .exec();
  }

  async respondIfPending(
    id: Types.ObjectId,
    userId: Types.ObjectId,
    expectedVersion: number,
    action: InvitationAction,
    now: Date,
    session: ClientSession,
  ): Promise<MembershipRecord | null> {
    return this.memberships
      .findOneAndUpdate(
        { _id: id, user_id: userId, __v: expectedVersion, status: 'pending' },
        {
          $set: {
            status: action === 'accept' ? 'active' : 'declined',
            responded_at: now,
            accepted_at: action === 'accept' ? now : null,
            status_changed_by_user_id: userId,
          },
          $inc: { __v: 1 },
        },
        { new: true, session, runValidators: true },
      )
      .lean<MembershipRecord>()
      .exec();
  }

  async setStatusIfVersion(
    current: MembershipRecord,
    expectedVersion: number,
    status: OwnerMembershipStatus,
    actorId: Types.ObjectId,
    session: ClientSession,
  ): Promise<MembershipRecord | null> {
    return this.memberships
      .findOneAndUpdate(
        {
          _id: current._id,
          restaurant_id: current.restaurant_id,
          __v: expectedVersion,
          status: current.status,
          ...(status === 'active' ? { accepted_at: { $ne: null } } : {}),
        },
        { $set: { status, status_changed_by_user_id: actorId }, $inc: { __v: 1 } },
        { new: true, session, runValidators: true },
      )
      .lean<MembershipRecord>()
      .exec();
  }

  private async page(
    filter: FilterQuery<Membership>,
    page: number,
    limit: number,
  ): Promise<{ records: MembershipRecord[]; total: number }> {
    const total = await this.memberships.countDocuments(filter).exec();
    const skip = (page - 1) * limit;
    if (skip >= total) return { records: [], total };
    const records = await this.memberships
      .find(filter)
      .sort({ created_at: -1, _id: -1 })
      .skip(skip)
      .limit(limit)
      .lean<MembershipRecord[]>()
      .exec();
    return { records, total };
  }
}
