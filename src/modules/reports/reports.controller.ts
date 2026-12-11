import { Controller, Get, Param, Query } from '@nestjs/common';
import { Types } from 'mongoose';
import { ObjectIdPipe } from 'src/infrastructure/http/pipes/object-id.pipe';
import { CurrentActor } from 'src/modules/auth/decorators/current-actor.decorator';
import type { AuthActor } from 'src/modules/auth/types/auth.types';
import { RestaurantCapabilities } from 'src/modules/restaurants/access/restaurant-capabilities.decorator';
import { DailyReportQueryDto } from './dto/daily-report-query.dto';
import { ReportsService } from './reports.service';
import type { DailyReportResponse } from './reports.service';

@Controller('restaurants/:restaurantId/reports')
@RestaurantCapabilities('reports:read')
export class ReportsController {
  constructor(private readonly reports: ReportsService) {}

  @Get('daily')
  daily(
    @CurrentActor() actor: AuthActor,
    @Param('restaurantId', ObjectIdPipe) restaurantId: Types.ObjectId,
    @Query() query: DailyReportQueryDto,
  ): Promise<DailyReportResponse> {
    return this.reports.daily(actor, restaurantId, query);
  }
}
