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
import type { AuthActor } from 'src/modules/auth/types/auth.types';
import { CurrentRestaurant } from 'src/modules/restaurants/access/current-restaurant.decorator';
import type { RestaurantAccessContext } from 'src/modules/restaurants/access/restaurant-access.types';
import { RestaurantCapabilities } from 'src/modules/restaurants/access/restaurant-capabilities.decorator';
import { CreateCategoryDto } from './dto/create-category.dto';
import { CreateMenuItemDto } from './dto/create-menu-item.dto';
import { ListCategoriesQueryDto } from './dto/list-categories-query.dto';
import { ListMenuItemsQueryDto } from './dto/list-menu-items-query.dto';
import { SetItemAvailabilityDto } from './dto/set-item-availability.dto';
import { UpdateCategoryDto } from './dto/update-category.dto';
import { UpdateMenuItemDto } from './dto/update-menu-item.dto';
import type {
  CategoryPageResponse,
  CategoryResponse,
  MenuItemPageResponse,
  MenuItemResponse,
} from './menu-response.mapper';
import { MenuService } from './menu.service';

@Controller('restaurants/:restaurantId/menu')
@RestaurantCapabilities('menu:read')
export class MenuController {
  constructor(private readonly menu: MenuService) {}

  @Post('categories')
  @HttpCode(201)
  @RestaurantCapabilities('menu:manage')
  @UseGuards(NoQueryGuard)
  createCategory(
    @CurrentActor() actor: AuthActor,
    @CurrentRestaurant() context: RestaurantAccessContext,
    @Body() dto: CreateCategoryDto,
  ): Promise<CategoryResponse> {
    return this.menu.createCategory(actor, context, dto);
  }

  @Get('categories')
  listCategories(
    @CurrentRestaurant() context: RestaurantAccessContext,
    @Query() query: ListCategoriesQueryDto,
  ): Promise<CategoryPageResponse> {
    return this.menu.listCategories(context, query);
  }

  @Patch('categories/:categoryId')
  @RestaurantCapabilities('menu:manage')
  @UseGuards(NoQueryGuard)
  updateCategory(
    @CurrentActor() actor: AuthActor,
    @CurrentRestaurant() context: RestaurantAccessContext,
    @Param('categoryId', ObjectIdPipe) categoryId: Types.ObjectId,
    @Body() dto: UpdateCategoryDto,
  ): Promise<CategoryResponse> {
    return this.menu.updateCategory(actor, context, categoryId, dto);
  }

  @Delete('categories/:categoryId')
  @NoBody()
  @RestaurantCapabilities('menu:manage')
  @UseGuards(NoQueryGuard)
  deleteCategory(
    @CurrentActor() actor: AuthActor,
    @CurrentRestaurant() context: RestaurantAccessContext,
    @Param('categoryId', ObjectIdPipe) categoryId: Types.ObjectId,
  ): Promise<{ message: string }> {
    return this.menu.deleteCategory(actor, context, categoryId);
  }

  @Post('items')
  @HttpCode(201)
  @RestaurantCapabilities('menu:manage')
  @UseGuards(NoQueryGuard)
  createItem(
    @CurrentActor() actor: AuthActor,
    @CurrentRestaurant() context: RestaurantAccessContext,
    @Body() dto: CreateMenuItemDto,
  ): Promise<MenuItemResponse> {
    return this.menu.createItem(actor, context, dto);
  }

  @Get('items')
  listItems(
    @CurrentRestaurant() context: RestaurantAccessContext,
    @Query() query: ListMenuItemsQueryDto,
  ): Promise<MenuItemPageResponse> {
    return this.menu.listItems(context, query);
  }

  @Get('items/:itemId')
  @UseGuards(NoQueryGuard)
  getItem(
    @CurrentRestaurant() context: RestaurantAccessContext,
    @Param('itemId', ObjectIdPipe) itemId: Types.ObjectId,
  ): Promise<MenuItemResponse> {
    return this.menu.getItem(context, itemId);
  }

  @Patch('items/:itemId')
  @RestaurantCapabilities('menu:manage')
  @UseGuards(NoQueryGuard)
  updateItem(
    @CurrentActor() actor: AuthActor,
    @CurrentRestaurant() context: RestaurantAccessContext,
    @Param('itemId', ObjectIdPipe) itemId: Types.ObjectId,
    @Body() dto: UpdateMenuItemDto,
  ): Promise<MenuItemResponse> {
    return this.menu.updateItem(actor, context, itemId, dto);
  }

  @Delete('items/:itemId')
  @NoBody()
  @RestaurantCapabilities('menu:manage')
  @UseGuards(NoQueryGuard)
  archiveItem(
    @CurrentActor() actor: AuthActor,
    @CurrentRestaurant() context: RestaurantAccessContext,
    @Param('itemId', ObjectIdPipe) itemId: Types.ObjectId,
  ): Promise<MenuItemResponse> {
    return this.menu.archiveItem(actor, context, itemId);
  }

  @Patch('items/:itemId/availability')
  @RestaurantCapabilities('menu:availability')
  @UseGuards(NoQueryGuard)
  setAvailability(
    @CurrentActor() actor: AuthActor,
    @CurrentRestaurant() context: RestaurantAccessContext,
    @Param('itemId', ObjectIdPipe) itemId: Types.ObjectId,
    @Body() dto: SetItemAvailabilityDto,
  ): Promise<MenuItemResponse> {
    return this.menu.setAvailability(actor, context, itemId, dto.is_available);
  }
}
