import { Body, Controller, Get, Patch, UseGuards } from '@nestjs/common';
import { NoQueryGuard } from 'src/infrastructure/http/guards/no-query.guard';
import { CurrentActor } from 'src/modules/auth/decorators/current-actor.decorator';
import { UpdateProfileDto } from './dto/update-profile.dto';
import { UsersService } from './users.service';
import type { UserResponse } from './user-response.mapper';

@Controller('users/me')
@UseGuards(NoQueryGuard)
export class UsersController {
  constructor(private readonly users: UsersService) {}
  @Get()
  get(@CurrentActor('userId') userId: string): Promise<UserResponse> {
    return this.users.getProfile(userId);
  }
  @Patch()
  update(
    @CurrentActor('userId') userId: string,
    @Body() dto: UpdateProfileDto,
  ): Promise<UserResponse> {
    return this.users.updateProfile(userId, dto);
  }
}
