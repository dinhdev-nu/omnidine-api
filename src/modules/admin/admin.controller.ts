import { Body, Controller, Get, Param, Patch, Query, UseGuards } from '@nestjs/common';
import { Types } from 'mongoose';
import { NoQueryGuard } from 'src/infrastructure/http/guards/no-query.guard';
import { ObjectIdPipe } from 'src/infrastructure/http/pipes/object-id.pipe';
import { CurrentActor } from 'src/modules/auth/decorators/current-actor.decorator';
import { SystemRoles } from 'src/modules/auth/decorators/system-roles.decorator';
import type { AuthActor } from 'src/modules/auth/types/auth.types';
import type {
  RestaurantPageResponse,
  RestaurantResponse,
} from 'src/modules/restaurants/restaurant-response.mapper';
import type { AdminUserPageResponse, AdminUserResponse } from './admin-response.mapper';
import { AdminService } from './admin.service';
import { ListAdminRestaurantsQueryDto } from './dto/list-admin-restaurants-query.dto';
import { ListAdminUsersQueryDto } from './dto/list-admin-users-query.dto';
import { SetRestaurantStatusDto } from './dto/set-restaurant-status.dto';
import { SetUserStatusDto } from './dto/set-user-status.dto';

@Controller('admin')
@SystemRoles('admin')
export class AdminController {
  constructor(private readonly admin: AdminService) {}

  @Get('users')
  listUsers(
    @CurrentActor() actor: AuthActor,
    @Query() query: ListAdminUsersQueryDto,
  ): Promise<AdminUserPageResponse> {
    return this.admin.listUsers(actor, query);
  }

  @Patch('users/:userId/status')
  @UseGuards(NoQueryGuard)
  setUserStatus(
    @CurrentActor() actor: AuthActor,
    @Param('userId', ObjectIdPipe) userId: Types.ObjectId,
    @Body() input: SetUserStatusDto,
  ): Promise<AdminUserResponse> {
    return this.admin.setUserStatus(actor, userId, input);
  }

  @Get('restaurants')
  listRestaurants(
    @CurrentActor() actor: AuthActor,
    @Query() query: ListAdminRestaurantsQueryDto,
  ): Promise<RestaurantPageResponse> {
    return this.admin.listRestaurants(actor, query);
  }

  @Patch('restaurants/:restaurantId/status')
  @UseGuards(NoQueryGuard)
  setRestaurantStatus(
    @CurrentActor() actor: AuthActor,
    @Param('restaurantId', ObjectIdPipe) restaurantId: Types.ObjectId,
    @Body() input: SetRestaurantStatusDto,
  ): Promise<RestaurantResponse> {
    return this.admin.setRestaurantStatus(actor, restaurantId, input);
  }
}
