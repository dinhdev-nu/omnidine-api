import { Injectable } from '@nestjs/common';
import { Types } from 'mongoose';
import type { ClientSession } from 'mongoose';
import { ERROR_CODES } from 'src/infrastructure/http/constants/error-codes';
import type { PaginationQueryDto } from 'src/infrastructure/http/dto/pagination-query.dto';
import { ApiException } from 'src/infrastructure/http/exceptions/api.exception';
import { MongoTransactionService } from 'src/infrastructure/mongo/mongo-transaction.service';
import type { AuthActor } from 'src/modules/auth/types/auth.types';
import { RestaurantRepository } from 'src/modules/restaurants/persistence/restaurant.repository';
import type { RestaurantRecord } from 'src/modules/restaurants/persistence/restaurant.schema';
import { UserRepository } from 'src/modules/users/persistence/user.repository';
import type { UserRecord } from 'src/modules/users/persistence/user.schema';
import type { InviteStaffDto } from './dto/invite-staff.dto';
import type { ListStaffQueryDto } from './dto/list-staff-query.dto';
import type { RespondInvitationDto } from './dto/respond-invitation.dto';
import type { SetMembershipStatusDto } from './dto/set-membership-status.dto';
import { toInvitationResponse, toMembershipResponse } from './membership-response.mapper';
import type {
  InvitationPageResponse,
  MembershipPageResponse,
  MembershipResponse,
} from './membership-response.mapper';
import { MembershipRepository } from './persistence/membership.repository';
import type { MembershipRecord } from './persistence/membership.schema';

function notFound(): ApiException {
  return new ApiException(404, ERROR_CODES.NOT_FOUND, 'Membership or restaurant not found.');
}

function conflict(membership: MembershipRecord, reason = 'INVALID_TRANSITION'): ApiException {
  return new ApiException(
    409,
    ERROR_CODES.CONFLICT,
    'Membership has changed or cannot make this transition.',
    {
      reason,
      current_version: membership.__v,
    },
  );
}

function unavailable(): ApiException {
  return new ApiException(503, ERROR_CODES.INTERNAL, 'Membership service is unavailable.', {
    reason: 'DEPENDENCY_UNAVAILABLE',
  });
}

@Injectable()
export class StaffService {
  constructor(
    private readonly memberships: MembershipRepository,
    private readonly restaurants: RestaurantRepository,
    private readonly users: UserRepository,
    private readonly transactions: MongoTransactionService,
  ) {}

  async invite(
    actor: AuthActor,
    restaurantId: Types.ObjectId,
    dto: InviteStaffDto,
  ): Promise<{ membership: MembershipResponse; created: boolean }> {
    return this.database(() =>
      this.transactions.run(async (session) => {
        const restaurant = await this.ownedRestaurant(actor, restaurantId, session);
        if (restaurant.deleted_at !== null) throw this.archived();
        const user = await this.users.findByEmail(dto.email, session);
        if (!user || user.status !== 'active' || !user.email_verified_at) {
          throw new ApiException(
            400,
            ERROR_CODES.VALIDATION,
            'Account is not ready to receive invitations.',
            {
              reason: 'INVITEE_NOT_READY',
            },
          );
        }
        if (user._id.equals(restaurant.owner_id)) {
          throw new ApiException(
            400,
            ERROR_CODES.VALIDATION,
            'The owner cannot be invited as staff.',
            {
              reason: 'SELF_INVITATION',
            },
          );
        }
        const existing = await this.memberships.findByRestaurantAndUser(
          restaurantId,
          user._id,
          session,
        );
        if (existing?.status === 'pending') {
          return { membership: toMembershipResponse(existing, user), created: false };
        }
        if (existing && (existing.status === 'active' || existing.accepted_at !== null)) {
          throw conflict(existing);
        }
        await this.requireActiveRestaurant(restaurantId, session);
        const actorId = new Types.ObjectId(actor.userId);
        const now = new Date();
        const membership = existing
          ? await this.memberships.reinviteIfVersion(
              existing._id,
              restaurantId,
              existing.__v,
              actorId,
              now,
              session,
            )
          : await this.memberships.createPending(
              { restaurantId, userId: user._id, actorId, now },
              session,
            );
        if (!membership) {
          if (existing) throw conflict(existing, 'STALE_VERSION');
          throw unavailable();
        }
        return { membership: toMembershipResponse(membership, user), created: true };
      }),
    );
  }

  async list(
    actor: AuthActor,
    restaurantId: Types.ObjectId,
    query: ListStaffQueryDto,
  ): Promise<MembershipPageResponse> {
    return this.database(async () => {
      await this.ownedRestaurant(actor, restaurantId);
      const result = await this.memberships.listInRestaurant(restaurantId, query);
      const users = await this.users.findByIds(result.records.map((record) => record.user_id));
      const byId = new Map(users.map((user) => [user._id.toHexString(), user]));
      return {
        data: result.records.map((record) =>
          toMembershipResponse(record, this.user(byId, record.user_id)),
        ),
        pagination: {
          page: query.page,
          limit: query.limit,
          total: result.total,
          total_pages: Math.ceil(result.total / query.limit),
        },
      };
    });
  }

  async get(
    actor: AuthActor,
    restaurantId: Types.ObjectId,
    membershipId: Types.ObjectId,
  ): Promise<MembershipResponse> {
    return this.database(async () => {
      await this.ownedRestaurant(actor, restaurantId);
      const membership = await this.memberships.findByIdInRestaurant(membershipId, restaurantId);
      if (!membership) throw notFound();
      return this.response(membership);
    });
  }

  async setStatus(
    actor: AuthActor,
    restaurantId: Types.ObjectId,
    membershipId: Types.ObjectId,
    dto: SetMembershipStatusDto,
  ): Promise<MembershipResponse> {
    return this.database(() =>
      this.transactions.run(async (session) => {
        const restaurant = await this.ownedRestaurant(actor, restaurantId, session);
        const membership = await this.memberships.findByIdInRestaurant(
          membershipId,
          restaurantId,
          session,
        );
        if (!membership) throw notFound();
        if (membership.__v !== dto.expected_version) throw conflict(membership, 'STALE_VERSION');
        if (
          membership.status === 'declined' ||
          (dto.status === 'active' && !membership.accepted_at)
        ) {
          throw conflict(membership);
        }
        if (dto.status === 'active' && restaurant.deleted_at !== null) throw this.archived();
        if (membership.status === dto.status) return this.response(membership, session);
        if (dto.status === 'active') await this.requireActiveRestaurant(restaurantId, session);
        const updated = await this.memberships.setStatusIfVersion(
          membership,
          dto.expected_version,
          dto.status,
          new Types.ObjectId(actor.userId),
          session,
        );
        if (!updated) throw conflict(membership, 'STALE_VERSION');
        return this.response(updated, session);
      }),
    );
  }

  async listInvitations(
    actor: AuthActor,
    query: PaginationQueryDto,
  ): Promise<InvitationPageResponse> {
    return this.database(async () => {
      const result = await this.memberships.listPendingInvitationsForUser(
        new Types.ObjectId(actor.userId),
        query,
      );
      const restaurants = await this.restaurants.findByIds(
        result.records.map((record) => record.restaurant_id),
      );
      const byRestaurantId = new Map(
        restaurants.map((restaurant) => [restaurant._id.toHexString(), restaurant]),
      );
      const users = await this.users.findByIds([
        new Types.ObjectId(actor.userId),
        ...restaurants.map((restaurant) => restaurant.owner_id),
      ]);
      const byUserId = new Map(users.map((user) => [user._id.toHexString(), user]));
      return {
        data: result.records.map((record) => {
          const restaurant = byRestaurantId.get(record.restaurant_id.toHexString());
          if (!restaurant) throw unavailable();
          return toInvitationResponse(
            record,
            restaurant,
            this.user(byUserId, record.user_id),
            this.user(byUserId, restaurant.owner_id),
          );
        }),
        pagination: {
          page: query.page,
          limit: query.limit,
          total: result.total,
          total_pages: Math.ceil(result.total / query.limit),
        },
      };
    });
  }

  async respond(
    actor: AuthActor,
    membershipId: Types.ObjectId,
    dto: RespondInvitationDto,
  ): Promise<MembershipResponse> {
    return this.database(() =>
      this.transactions.run(async (session) => {
        const userId = new Types.ObjectId(actor.userId);
        const membership = await this.memberships.findById(membershipId, session);
        if (!membership || !membership.user_id.equals(userId)) throw notFound();
        if (membership.__v !== dto.expected_version) throw conflict(membership, 'STALE_VERSION');
        if (membership.status !== 'pending') throw conflict(membership);
        const restaurant = await this.restaurants.findById(membership.restaurant_id, session);
        if (!restaurant) throw notFound();
        if (dto.action === 'accept') await this.requireActiveRestaurant(restaurant._id, session);
        const updated = await this.memberships.respondIfPending(
          membershipId,
          userId,
          dto.expected_version,
          dto.action,
          new Date(),
          session,
        );
        if (!updated) throw conflict(membership, 'STALE_VERSION');
        return this.response(updated, session);
      }),
    );
  }

  private async ownedRestaurant(
    actor: AuthActor,
    restaurantId: Types.ObjectId,
    session?: ClientSession,
  ): Promise<RestaurantRecord> {
    const restaurant = await this.restaurants.findOwned(
      restaurantId,
      new Types.ObjectId(actor.userId),
      session,
    );
    if (!restaurant) throw notFound();
    return restaurant;
  }

  private async requireActiveRestaurant(
    restaurantId: Types.ObjectId,
    session: ClientSession,
  ): Promise<void> {
    if (!(await this.restaurants.touchActive(restaurantId, session))) throw this.archived();
  }

  private archived(): ApiException {
    return new ApiException(409, ERROR_CODES.CONFLICT, 'Restaurant is archived.', {
      reason: 'RESTAURANT_ARCHIVED',
    });
  }

  private async response(
    membership: MembershipRecord,
    session?: ClientSession,
  ): Promise<MembershipResponse> {
    const user = await this.users.findById(membership.user_id, session);
    if (!user) throw unavailable();
    return toMembershipResponse(membership, user);
  }

  private user(users: ReadonlyMap<string, UserRecord>, id: Types.ObjectId): UserRecord {
    const user = users.get(id.toHexString());
    if (!user) throw unavailable();
    return user;
  }

  private async database<T>(operation: () => Promise<T>): Promise<T> {
    try {
      return await operation();
    } catch (error: unknown) {
      if (error instanceof ApiException) throw error;
      throw unavailable();
    }
  }
}
