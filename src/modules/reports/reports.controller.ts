import { Controller, Get, Param, Query } from '@nestjs/common';
import { Types } from 'mongoose';
import { ObjectIdPipe } from 'src/infrastructure/http/pipes/object-id.pipe';
import { CurrentActor } from 'src/modules/auth/decorators/current-actor.decorator';
import type { AuthActor } from 'src/modules/auth/types/auth.types';
import { RestaurantCapabilities } from 'src/modules/restaurants/access/restaurant-capabilities.decorator';
import { ReportRangeQueryDto } from './dto/report-range-query.dto';
import { ReportsService } from './reports.service';
import type { ReportRangeResponse } from './reports.service';

@Controller('restaurants/:restaurantId/reports')
@RestaurantCapabilities('reports:read')
export class ReportsController {
  constructor(private readonly reports: ReportsService) {}

  @Get()
  range(
    @CurrentActor() actor: AuthActor,
    @Param('restaurantId', ObjectIdPipe) restaurantId: Types.ObjectId,
    @Query() query: ReportRangeQueryDto,
  ): Promise<ReportRangeResponse> {
    return this.reports.range(actor, restaurantId, query);
  }
}
