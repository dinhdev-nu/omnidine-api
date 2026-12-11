import { Controller, Get, Param, UseGuards } from '@nestjs/common';
import { Public } from 'src/infrastructure/http/decorators/public.decorator';
import { NoQueryGuard } from 'src/infrastructure/http/guards/no-query.guard';
import { CheckSlugDto } from './dto/check-slug.dto';
import type { PublicRestaurantResponse } from './restaurant-response.mapper';
import { RestaurantsService } from './restaurants.service';

@Controller('public/restaurants')
@Public()
@UseGuards(NoQueryGuard)
export class PublicRestaurantsController {
  constructor(private readonly restaurants: RestaurantsService) {}

  @Get(':slug')
  get(@Param() params: CheckSlugDto): Promise<PublicRestaurantResponse> {
    return this.restaurants.getPublic(params.slug);
  }
}
