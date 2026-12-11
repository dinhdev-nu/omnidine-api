import { Controller, Get, Query } from '@nestjs/common';
import { PaginationQueryDto } from 'src/infrastructure/http/dto/pagination-query.dto';
import { CurrentActor } from 'src/modules/auth/decorators/current-actor.decorator';
import type { WorkspacePageResponse } from './restaurant-response.mapper';
import { WorkspaceService } from './workspace.service';

@Controller('users/me/restaurants')
export class WorkspaceController {
  constructor(private readonly workspaces: WorkspaceService) {}

  @Get()
  list(
    @CurrentActor('userId') userId: string,
    @Query() query: PaginationQueryDto,
  ): Promise<WorkspacePageResponse> {
    return this.workspaces.list(userId, query);
  }
}
