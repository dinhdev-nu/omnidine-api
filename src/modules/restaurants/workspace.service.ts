import { Injectable } from '@nestjs/common';
import { Types } from 'mongoose';
import { PaginationQueryDto } from 'src/infrastructure/http/dto/pagination-query.dto';
import { ERROR_CODES } from 'src/infrastructure/http/constants/error-codes';
import { ApiException } from 'src/infrastructure/http/exceptions/api.exception';
import { MembershipRepository } from 'src/modules/staff/persistence/membership.repository';
import { RestaurantRepository } from './persistence/restaurant.repository';
import { toRestaurantResponse } from './restaurant-response.mapper';
import type { WorkspacePageResponse, WorkspaceResponse } from './restaurant-response.mapper';

@Injectable()
export class WorkspaceService {
  constructor(
    private readonly restaurants: RestaurantRepository,
    private readonly memberships: MembershipRepository,
  ) {}

  async list(userId: string, query: PaginationQueryDto): Promise<WorkspacePageResponse> {
    try {
      const id = new Types.ObjectId(userId);
      const memberships = await this.memberships.findActiveForUser(id);
      const membershipByRestaurant = new Map(
        memberships.map((membership) => [membership.restaurant_id.toHexString(), membership._id]),
      );
      const result = await this.restaurants.listWorkspaces(
        id,
        memberships.map((membership) => membership.restaurant_id),
        query.page,
        query.limit,
      );
      const data = result.records.map((restaurant): WorkspaceResponse => {
        const owned = restaurant.owner_id.equals(id);
        const membershipId = membershipByRestaurant.get(restaurant._id.toHexString());
        if (!owned && !membershipId) throw new Error('Workspace membership is unavailable.');
        return {
          restaurant: toRestaurantResponse(restaurant),
          role: owned ? 'owner' : 'staff',
          membership_id: owned ? null : (membershipId?.toHexString() ?? null),
        };
      });
      return {
        data,
        pagination: {
          page: query.page,
          limit: query.limit,
          total: result.total,
          total_pages: Math.ceil(result.total / query.limit),
        },
      };
    } catch {
      throw new ApiException(503, ERROR_CODES.INTERNAL, 'Workspace service is unavailable.', {
        reason: 'DEPENDENCY_UNAVAILABLE',
      });
    }
  }
}
