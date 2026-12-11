import { Injectable } from '@nestjs/common';
import { Types } from 'mongoose';
import { ERROR_CODES } from 'src/infrastructure/http/constants/error-codes';
import { ApiException } from 'src/infrastructure/http/exceptions/api.exception';
import { MongoTransactionService } from 'src/infrastructure/mongo/mongo-transaction.service';
import { UserSessionRepository } from 'src/modules/auth/persistence/user-session.repository';
import type { AuthActor } from 'src/modules/auth/types/auth.types';
import { RestaurantRepository } from 'src/modules/restaurants/persistence/restaurant.repository';
import { toRestaurantResponse } from 'src/modules/restaurants/restaurant-response.mapper';
import type {
  RestaurantPageResponse,
  RestaurantResponse,
} from 'src/modules/restaurants/restaurant-response.mapper';
import { UserRepository } from 'src/modules/users/persistence/user.repository';
import { toAdminUserResponse } from './admin-response.mapper';
import type { AdminUserPageResponse, AdminUserResponse } from './admin-response.mapper';
import type { ListAdminRestaurantsQueryDto } from './dto/list-admin-restaurants-query.dto';
import type { ListAdminUsersQueryDto } from './dto/list-admin-users-query.dto';
import type { SetRestaurantStatusDto } from './dto/set-restaurant-status.dto';
import type { SetUserStatusDto } from './dto/set-user-status.dto';

function requireAdmin(actor: AuthActor): void {
  if (actor.systemRole !== 'admin')
    throw new ApiException(403, ERROR_CODES.FORBIDDEN, 'Admin access is required.');
}

function missingResource(): ApiException {
  return new ApiException(404, ERROR_CODES.NOT_FOUND, 'Admin resource not found.');
}

@Injectable()
export class AdminService {
  constructor(
    private readonly users: UserRepository,
    private readonly sessions: UserSessionRepository,
    private readonly restaurants: RestaurantRepository,
    private readonly transactions: MongoTransactionService,
  ) {}

  async listUsers(actor: AuthActor, query: ListAdminUsersQueryDto): Promise<AdminUserPageResponse> {
    requireAdmin(actor);
    return this.database(async () => {
      const result = await this.users.listForAdmin({
        page: query.page,
        limit: query.limit,
        status: query.status,
        search: query.q,
      });
      return {
        data: result.records.map(toAdminUserResponse),
        pagination: {
          page: query.page,
          limit: query.limit,
          total: result.total,
          total_pages: Math.ceil(result.total / query.limit),
        },
      };
    });
  }

  async setUserStatus(
    actor: AuthActor,
    userId: Types.ObjectId,
    input: SetUserStatusDto,
  ): Promise<AdminUserResponse> {
    requireAdmin(actor);
    if (actor.userId === userId.toHexString())
      throw new ApiException(
        403,
        ERROR_CODES.FORBIDDEN,
        'Admin accounts cannot be status targets.',
        { reason: 'ADMIN_TARGET_FORBIDDEN' },
      );
    return this.database(() =>
      this.transactions.run(async (session) => {
        const target = await this.users.findById(userId, session);
        if (!target) throw missingResource();
        if (target.system_role === 'admin')
          throw new ApiException(
            403,
            ERROR_CODES.FORBIDDEN,
            'Admin accounts cannot be status targets.',
            { reason: 'ADMIN_TARGET_FORBIDDEN' },
          );
        const status =
          input.action === 'lock' ? 'inactive' : target.email_verified_at ? 'active' : 'pending';
        const updated = await this.users.setStatusByAdmin(
          userId,
          status,
          input.reason,
          new Types.ObjectId(actor.userId),
          new Date(),
          session,
        );
        if (!updated)
          throw new ApiException(409, ERROR_CODES.CONFLICT, 'User status changed.', {
            reason: 'USER_STATUS_CHANGED',
          });
        if (input.action === 'lock') await this.sessions.revokeAll(userId, session);
        return toAdminUserResponse(updated);
      }),
    );
  }

  async listRestaurants(
    actor: AuthActor,
    query: ListAdminRestaurantsQueryDto,
  ): Promise<RestaurantPageResponse> {
    requireAdmin(actor);
    return this.database(async () => {
      const result = await this.restaurants.listForAdmin({
        page: query.page,
        limit: query.limit,
        platformStatus: query.platform_status,
        ownerId: query.owner_id === undefined ? undefined : new Types.ObjectId(query.owner_id),
        search: query.q,
      });
      return {
        data: result.records.map(toRestaurantResponse),
        pagination: {
          page: query.page,
          limit: query.limit,
          total: result.total,
          total_pages: Math.ceil(result.total / query.limit),
        },
      };
    });
  }

  async setRestaurantStatus(
    actor: AuthActor,
    restaurantId: Types.ObjectId,
    input: SetRestaurantStatusDto,
  ): Promise<RestaurantResponse> {
    requireAdmin(actor);
    return this.database(async () => {
      const updated = await this.restaurants.setPlatformStatusByAdmin(
        restaurantId,
        input.status,
        input.reason,
        new Types.ObjectId(actor.userId),
        new Date(),
      );
      if (!updated) throw missingResource();
      return toRestaurantResponse(updated);
    });
  }

  private async database<T>(operation: () => Promise<T>): Promise<T> {
    try {
      return await operation();
    } catch (error: unknown) {
      if (error instanceof ApiException) throw error;
      throw new ApiException(503, ERROR_CODES.INTERNAL, 'Admin service is unavailable.', {
        reason: 'DEPENDENCY_UNAVAILABLE',
      });
    }
  }
}
