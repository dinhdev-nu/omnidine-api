import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { Types } from 'mongoose';
import { NoBody } from 'src/infrastructure/http/decorators/no-body.decorator';
import { NoQueryGuard } from 'src/infrastructure/http/guards/no-query.guard';
import { ObjectIdPipe } from 'src/infrastructure/http/pipes/object-id.pipe';
import { CurrentActor } from 'src/modules/auth/decorators/current-actor.decorator';
import { RestaurantCapabilities } from './access/restaurant-capabilities.decorator';
import { CheckSlugDto } from './dto/check-slug.dto';
import { CreateRestaurantDto } from './dto/create-restaurant.dto';
import { ListRestaurantsQueryDto } from './dto/list-restaurants-query.dto';
import { PublishRestaurantDto } from './dto/publish-restaurant.dto';
import { SetReceivingDto } from './dto/set-receiving.dto';
import { UpdateRestaurantDto } from './dto/update-restaurant.dto';
import type { RestaurantPageResponse, RestaurantResponse } from './restaurant-response.mapper';
import { RestaurantsService } from './restaurants.service';

@Controller('restaurants')
export class RestaurantsController {
  constructor(private readonly restaurants: RestaurantsService) {}

  @Post()
  @HttpCode(201)
  @UseGuards(NoQueryGuard)
  create(
    @CurrentActor('userId') userId: string,
    @Body() dto: CreateRestaurantDto,
  ): Promise<RestaurantResponse> {
    return this.restaurants.create(userId, dto);
  }

  @Get()
  list(
    @CurrentActor('userId') userId: string,
    @Query() query: ListRestaurantsQueryDto,
  ): Promise<RestaurantPageResponse> {
    return this.restaurants.listOwned(userId, query);
  }

  @Post('check-slug')
  @HttpCode(200)
  @UseGuards(NoQueryGuard)
  checkSlug(@Body() dto: CheckSlugDto): Promise<{ slug: string; available: boolean }> {
    return this.restaurants.checkSlug(dto.slug);
  }

  @Get(':restaurantId')
  @RestaurantCapabilities('restaurant:read')
  @UseGuards(NoQueryGuard)
  get(
    @CurrentActor('userId') userId: string,
    @Param('restaurantId', ObjectIdPipe) id: Types.ObjectId,
  ): Promise<RestaurantResponse> {
    return this.restaurants.get(userId, id);
  }

  @Patch(':restaurantId')
  @RestaurantCapabilities('restaurant:manage')
  @UseGuards(NoQueryGuard)
  update(
    @CurrentActor('userId') userId: string,
    @Param('restaurantId', ObjectIdPipe) id: Types.ObjectId,
    @Body() dto: UpdateRestaurantDto,
  ): Promise<RestaurantResponse> {
    return this.restaurants.update(userId, id, dto);
  }

  @Delete(':restaurantId')
  @NoBody()
  @RestaurantCapabilities('restaurant:manage')
  @UseGuards(NoQueryGuard)
  archive(
    @CurrentActor('userId') userId: string,
    @Param('restaurantId', ObjectIdPipe) id: Types.ObjectId,
  ): Promise<RestaurantResponse> {
    return this.restaurants.archive(userId, id);
  }

  @Patch(':restaurantId/publish')
  @RestaurantCapabilities('restaurant:manage')
  @UseGuards(NoQueryGuard)
  publish(
    @CurrentActor('userId') userId: string,
    @Param('restaurantId', ObjectIdPipe) id: Types.ObjectId,
    @Body() dto: PublishRestaurantDto,
  ): Promise<RestaurantResponse> {
    return this.restaurants.setPublication(userId, id, dto.is_published);
  }

  @Patch(':restaurantId/online-orders')
  @RestaurantCapabilities('restaurant:manage')
  @UseGuards(NoQueryGuard)
  receiving(
    @CurrentActor('userId') userId: string,
    @Param('restaurantId', ObjectIdPipe) id: Types.ObjectId,
    @Body() dto: SetReceivingDto,
  ): Promise<RestaurantResponse> {
    return this.restaurants.setReceiving(userId, id, dto.accepts_orders);
  }
}
