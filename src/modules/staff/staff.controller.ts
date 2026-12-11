import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { Types } from 'mongoose';
import { NoQueryGuard } from 'src/infrastructure/http/guards/no-query.guard';
import { ObjectIdPipe } from 'src/infrastructure/http/pipes/object-id.pipe';
import { CurrentActor } from 'src/modules/auth/decorators/current-actor.decorator';
import type { AuthActor } from 'src/modules/auth/types/auth.types';
import { RestaurantCapabilities } from 'src/modules/restaurants/access/restaurant-capabilities.decorator';
import { InviteStaffDto } from './dto/invite-staff.dto';
import { ListStaffQueryDto } from './dto/list-staff-query.dto';
import { SetMembershipStatusDto } from './dto/set-membership-status.dto';
import type { MembershipPageResponse, MembershipResponse } from './membership-response.mapper';
import { StaffService } from './staff.service';

@Controller('restaurants/:restaurantId/staff')
@RestaurantCapabilities('staff:manage')
export class StaffController {
  constructor(private readonly staff: StaffService) {}

  @Post()
  @HttpCode(201)
  @UseGuards(NoQueryGuard)
  async invite(
    @CurrentActor() actor: AuthActor,
    @Param('restaurantId', ObjectIdPipe) restaurantId: Types.ObjectId,
    @Body() dto: InviteStaffDto,
    @Res({ passthrough: true }) response: Response,
  ): Promise<MembershipResponse> {
    const result = await this.staff.invite(actor, restaurantId, dto);
    response.status(result.created ? 201 : 200);
    return result.membership;
  }

  @Get()
  list(
    @CurrentActor() actor: AuthActor,
    @Param('restaurantId', ObjectIdPipe) restaurantId: Types.ObjectId,
    @Query() query: ListStaffQueryDto,
  ): Promise<MembershipPageResponse> {
    return this.staff.list(actor, restaurantId, query);
  }

  @Get(':membershipId')
  @UseGuards(NoQueryGuard)
  get(
    @CurrentActor() actor: AuthActor,
    @Param('restaurantId', ObjectIdPipe) restaurantId: Types.ObjectId,
    @Param('membershipId', ObjectIdPipe) membershipId: Types.ObjectId,
  ): Promise<MembershipResponse> {
    return this.staff.get(actor, restaurantId, membershipId);
  }

  @Patch(':membershipId/status')
  @UseGuards(NoQueryGuard)
  setStatus(
    @CurrentActor() actor: AuthActor,
    @Param('restaurantId', ObjectIdPipe) restaurantId: Types.ObjectId,
    @Param('membershipId', ObjectIdPipe) membershipId: Types.ObjectId,
    @Body() dto: SetMembershipStatusDto,
  ): Promise<MembershipResponse> {
    return this.staff.setStatus(actor, restaurantId, membershipId, dto);
  }
}
