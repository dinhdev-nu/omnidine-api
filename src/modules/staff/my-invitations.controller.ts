import { Body, Controller, Get, HttpCode, Param, Post, Query, UseGuards } from '@nestjs/common';
import { Types } from 'mongoose';
import { PaginationQueryDto } from 'src/infrastructure/http/dto/pagination-query.dto';
import { NoQueryGuard } from 'src/infrastructure/http/guards/no-query.guard';
import { ObjectIdPipe } from 'src/infrastructure/http/pipes/object-id.pipe';
import { CurrentActor } from 'src/modules/auth/decorators/current-actor.decorator';
import type { AuthActor } from 'src/modules/auth/types/auth.types';
import { RespondInvitationDto } from './dto/respond-invitation.dto';
import type { InvitationPageResponse, MembershipResponse } from './membership-response.mapper';
import { StaffService } from './staff.service';

@Controller('users/me/invitations')
export class MyInvitationsController {
  constructor(private readonly staff: StaffService) {}

  @Get()
  list(
    @CurrentActor() actor: AuthActor,
    @Query() query: PaginationQueryDto,
  ): Promise<InvitationPageResponse> {
    return this.staff.listInvitations(actor, query);
  }

  @Post(':membershipId/respond')
  @HttpCode(200)
  @UseGuards(NoQueryGuard)
  respond(
    @CurrentActor() actor: AuthActor,
    @Param('membershipId', ObjectIdPipe) membershipId: Types.ObjectId,
    @Body() dto: RespondInvitationDto,
  ): Promise<MembershipResponse> {
    return this.staff.respond(actor, membershipId, dto);
  }
}
