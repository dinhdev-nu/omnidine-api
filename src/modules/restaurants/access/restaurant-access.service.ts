import { Injectable } from '@nestjs/common';
import { Types } from 'mongoose';
import type { ClientSession } from 'mongoose';
import { ERROR_CODES } from 'src/infrastructure/http/constants/error-codes';
import { ApiException } from 'src/infrastructure/http/exceptions/api.exception';
import type { AuthActor } from 'src/modules/auth/types/auth.types';
import { MembershipRepository } from 'src/modules/staff/persistence/membership.repository';
import { RestaurantRepository } from '../persistence/restaurant.repository';
import type { RestaurantRecord } from '../persistence/restaurant.schema';
import type {
  RestaurantAccessContext,
  RestaurantCapability,
  RestaurantRole,
} from './restaurant-access.types';

function unavailableScope(): ApiException {
  return new ApiException(404, ERROR_CODES.NOT_FOUND, 'Restaurant not found.');
}

@Injectable()
export class RestaurantAccessService {
  constructor(
    private readonly restaurants: RestaurantRepository,
    private readonly memberships: MembershipRepository,
  ) {}

  async resolve(
    actor: AuthActor,
    restaurantId: Types.ObjectId,
    capabilities: readonly RestaurantCapability[],
    session?: ClientSession,
  ): Promise<RestaurantAccessContext> {
    const { context } = await this.resolveWithRestaurant(
      actor,
      restaurantId,
      capabilities,
      session,
    );
    return context;
  }

  // Reuse the authorized record only within the snapshot that established access.
  async resolveWithRestaurant(
    actor: AuthActor,
    restaurantId: Types.ObjectId,
    capabilities: readonly RestaurantCapability[],
    session?: ClientSession,
  ): Promise<{ context: RestaurantAccessContext; restaurant: RestaurantRecord }> {
    try {
      const restaurant = await this.restaurants.findById(restaurantId, session);
      if (!restaurant) throw unavailableScope();

      let role: RestaurantRole;
      let membershipId: string | null = null;
      if (restaurant.owner_id.toHexString() === actor.userId) {
        role = 'owner';
      } else {
        if (restaurant.deleted_at !== null) throw unavailableScope();
        const membership = await this.memberships.findActiveByRestaurantAndUser(
          restaurantId,
          new Types.ObjectId(actor.userId),
          session,
        );
        if (!membership) throw unavailableScope();
        role = 'staff';
        membershipId = membership._id.toHexString();
      }

      if (
        role === 'staff' &&
        capabilities.some(
          (value) =>
            value !== 'operations:access' &&
            value !== 'menu:read' &&
            value !== 'menu:availability' &&
            value !== 'orders:read' &&
            value !== 'payments:read' &&
            value !== 'tables:read',
        )
      ) {
        throw new ApiException(403, ERROR_CODES.FORBIDDEN, 'This action requires the owner.');
      }
      if (restaurant.deleted_at !== null && capabilities.includes('operations:access')) {
        throw new ApiException(403, ERROR_CODES.FORBIDDEN, 'Restaurant is archived.', {
          reason: 'RESTAURANT_ARCHIVED',
        });
      }
      return {
        context: {
          userId: actor.userId,
          restaurantId: restaurantId.toHexString(),
          role,
          membershipId,
        },
        restaurant,
      };
    } catch (error: unknown) {
      if (error instanceof ApiException) throw error;
      throw new ApiException(503, ERROR_CODES.INTERNAL, 'Restaurant access is unavailable.', {
        reason: 'DEPENDENCY_UNAVAILABLE',
      });
    }
  }
}
