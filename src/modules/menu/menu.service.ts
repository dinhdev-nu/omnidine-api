import { Injectable } from '@nestjs/common';
import { Types } from 'mongoose';
import type { ClientSession } from 'mongoose';
import { ERROR_CODES } from 'src/infrastructure/http/constants/error-codes';
import { ApiException } from 'src/infrastructure/http/exceptions/api.exception';
import { MongoTransactionService } from 'src/infrastructure/mongo/mongo-transaction.service';
import type { AuthActor } from 'src/modules/auth/types/auth.types';
import { RestaurantAccessService } from 'src/modules/restaurants/access/restaurant-access.service';
import type {
  RestaurantAccessContext,
  RestaurantCapability,
} from 'src/modules/restaurants/access/restaurant-access.types';
import { evaluateReceiving } from 'src/modules/restaurants/domain/receiving-policy';
import { RestaurantRepository } from 'src/modules/restaurants/persistence/restaurant.repository';
import type { RestaurantRecord } from 'src/modules/restaurants/persistence/restaurant.schema';
import { toPublicRestaurantResponse } from 'src/modules/restaurants/restaurant-response.mapper';
import type { CreateCategoryDto } from './dto/create-category.dto';
import type { CreateMenuItemDto } from './dto/create-menu-item.dto';
import type { ListCategoriesQueryDto } from './dto/list-categories-query.dto';
import type { ListMenuItemsQueryDto } from './dto/list-menu-items-query.dto';
import type { UpdateCategoryDto } from './dto/update-category.dto';
import type { UpdateMenuItemDto } from './dto/update-menu-item.dto';
import {
  toCategoryResponse,
  toMenuItemResponse,
  toPublicCategoryResponse,
  toPublicMenuItemResponse,
} from './menu-response.mapper';
import type {
  CategoryPageResponse,
  CategoryResponse,
  MenuItemPageResponse,
  MenuItemResponse,
  PublicMenuResponse,
} from './menu-response.mapper';
import { MenuCategoryRepository } from './persistence/menu-category.repository';
import { MenuItemRepository } from './persistence/menu-item.repository';
import type { MenuItemRecord } from './persistence/menu-item.schema';

function missing(): ApiException {
  return new ApiException(404, ERROR_CODES.NOT_FOUND, 'Menu resource not found.');
}

function archived(): ApiException {
  return new ApiException(409, ERROR_CODES.CONFLICT, 'Restaurant is archived.', {
    reason: 'RESTAURANT_ARCHIVED',
  });
}

function requireChanges(dto: object): void {
  if (!Object.values(dto).some((value: unknown) => value !== undefined))
    throw new ApiException(400, ERROR_CODES.VALIDATION, 'At least one menu field is required.', {
      reason: 'INVALID_PAYLOAD',
    });
}

@Injectable()
export class MenuService {
  constructor(
    private readonly categories: MenuCategoryRepository,
    private readonly items: MenuItemRepository,
    private readonly restaurants: RestaurantRepository,
    private readonly access: RestaurantAccessService,
    private readonly transactions: MongoTransactionService,
  ) {}

  async createCategory(
    actor: AuthActor,
    context: RestaurantAccessContext,
    dto: CreateCategoryDto,
  ): Promise<CategoryResponse> {
    return this.database(() =>
      this.transactions.run(async (session) => {
        const restaurantId = await this.writable(actor, context, 'menu:manage', session);
        return toCategoryResponse(
          await this.categories.create(
            {
              restaurantId,
              name: dto.name,
              description: dto.description,
              sortOrder: dto.sort_order,
              isActive: dto.is_active,
            },
            session,
          ),
        );
      }),
    );
  }

  async listCategories(
    context: RestaurantAccessContext,
    query: ListCategoriesQueryDto,
  ): Promise<CategoryPageResponse> {
    return this.database(async () => {
      const restaurant = await this.readable(context);
      const page = await this.categories.listInRestaurant(restaurant._id, {
        page: query.page,
        limit: query.limit,
        isActive: query.is_active,
      });
      return {
        data: page.records.map(toCategoryResponse),
        pagination: {
          page: query.page,
          limit: query.limit,
          total: page.total,
          total_pages: Math.ceil(page.total / query.limit),
        },
      };
    });
  }

  async updateCategory(
    actor: AuthActor,
    context: RestaurantAccessContext,
    categoryId: Types.ObjectId,
    dto: UpdateCategoryDto,
  ): Promise<CategoryResponse> {
    requireChanges(dto);
    return this.database(() =>
      this.transactions.run(async (session) => {
        const restaurantId = await this.writable(actor, context, 'menu:manage', session);
        const category = await this.categories.updateInRestaurant(
          categoryId,
          restaurantId,
          {
            name: dto.name,
            description: dto.description,
            sortOrder: dto.sort_order,
            isActive: dto.is_active,
          },
          session,
        );
        if (!category) throw missing();
        return toCategoryResponse(category);
      }),
    );
  }

  async deleteCategory(
    actor: AuthActor,
    context: RestaurantAccessContext,
    categoryId: Types.ObjectId,
  ): Promise<{ message: string }> {
    return this.database(() =>
      this.transactions.run(async (session) => {
        const restaurantId = await this.writable(actor, context, 'menu:manage', session);
        // Creating or moving an item writes this same parent revision before assigning the reference.
        if (!(await this.categories.touchInRestaurant(categoryId, restaurantId, session)))
          throw missing();
        if (await this.items.hasUnarchivedInCategory(restaurantId, categoryId, session))
          throw new ApiException(409, ERROR_CODES.CONFLICT, 'Category still has menu items.', {
            reason: 'CATEGORY_NOT_EMPTY',
          });
        if (!(await this.categories.deleteInRestaurant(categoryId, restaurantId, session)))
          throw missing();
        return { message: 'Category deleted.' };
      }),
    );
  }

  async createItem(
    actor: AuthActor,
    context: RestaurantAccessContext,
    dto: CreateMenuItemDto,
  ): Promise<MenuItemResponse> {
    return this.database(() =>
      this.transactions.run(async (session) => {
        const restaurantId = await this.writable(actor, context, 'menu:manage', session);
        const categoryId = new Types.ObjectId(dto.category_id);
        if (!(await this.categories.touchInRestaurant(categoryId, restaurantId, session)))
          throw missing();
        return toMenuItemResponse(
          await this.items.create(
            {
              restaurantId,
              categoryId,
              name: dto.name,
              description: dto.description,
              basePrice: dto.base_price,
              sortOrder: dto.sort_order,
              isAvailable: dto.is_available,
            },
            session,
          ),
        );
      }),
    );
  }

  async listItems(
    context: RestaurantAccessContext,
    query: ListMenuItemsQueryDto,
  ): Promise<MenuItemPageResponse> {
    return this.database(async () => {
      const restaurant = await this.readable(context);
      if (context.role === 'staff' && query.archived !== 'exclude')
        throw new ApiException(403, ERROR_CODES.FORBIDDEN, 'Archived menu items are owner-only.');
      const categoryId =
        query.category_id === undefined ? undefined : new Types.ObjectId(query.category_id);
      if (categoryId && !(await this.categories.findByIdInRestaurant(categoryId, restaurant._id)))
        throw missing();
      const page = await this.items.listInRestaurant(restaurant._id, {
        page: query.page,
        limit: query.limit,
        archived: query.archived,
        categoryId,
        isAvailable: query.is_available,
        query: query.q,
      });
      return {
        data: page.records.map(toMenuItemResponse),
        pagination: {
          page: query.page,
          limit: query.limit,
          total: page.total,
          total_pages: Math.ceil(page.total / query.limit),
        },
      };
    });
  }

  async getItem(
    context: RestaurantAccessContext,
    itemId: Types.ObjectId,
  ): Promise<MenuItemResponse> {
    return this.database(async () => {
      const restaurant = await this.readable(context);
      const item = await this.items.findByIdInRestaurant(itemId, restaurant._id);
      if (!item || (item.deleted_at !== null && context.role !== 'owner')) throw missing();
      return toMenuItemResponse(item);
    });
  }

  async updateItem(
    actor: AuthActor,
    context: RestaurantAccessContext,
    itemId: Types.ObjectId,
    dto: UpdateMenuItemDto,
  ): Promise<MenuItemResponse> {
    requireChanges(dto);
    return this.database(() =>
      this.transactions.run(async (session) => {
        const restaurantId = await this.writable(actor, context, 'menu:manage', session);
        await this.mutableItem(itemId, restaurantId, session);
        const categoryId =
          dto.category_id === undefined ? undefined : new Types.ObjectId(dto.category_id);
        if (
          categoryId &&
          !(await this.categories.touchInRestaurant(categoryId, restaurantId, session))
        )
          throw missing();
        const item = await this.items.updateInRestaurant(
          itemId,
          restaurantId,
          {
            categoryId,
            name: dto.name,
            description: dto.description,
            basePrice: dto.base_price,
            sortOrder: dto.sort_order,
            isAvailable: dto.is_available,
          },
          session,
        );
        if (!item) throw missing();
        return toMenuItemResponse(item);
      }),
    );
  }

  async archiveItem(
    actor: AuthActor,
    context: RestaurantAccessContext,
    itemId: Types.ObjectId,
  ): Promise<MenuItemResponse> {
    return this.database(() =>
      this.transactions.run(async (session) => {
        const restaurantId = await this.writable(actor, context, 'menu:manage', session);
        await this.mutableItem(itemId, restaurantId, session);
        const item = await this.items.archiveInRestaurant(
          itemId,
          restaurantId,
          new Date(),
          session,
        );
        if (!item) throw missing();
        return toMenuItemResponse(item);
      }),
    );
  }

  async setAvailability(
    actor: AuthActor,
    context: RestaurantAccessContext,
    itemId: Types.ObjectId,
    isAvailable: boolean,
  ): Promise<MenuItemResponse> {
    return this.database(() =>
      this.transactions.run(async (session) => {
        const restaurantId = await this.writable(actor, context, 'menu:availability', session);
        const current = await this.mutableItem(itemId, restaurantId, session);
        if (current.is_available === isAvailable) return toMenuItemResponse(current);
        const item = await this.items.updateInRestaurant(
          itemId,
          restaurantId,
          { isAvailable },
          session,
        );
        if (!item) throw missing();
        return toMenuItemResponse(item);
      }),
    );
  }

  async getPublicMenu(slug: string): Promise<PublicMenuResponse> {
    return this.database(async () => {
      const restaurant = await this.restaurants.findBySlug(slug);
      if (!restaurant || restaurant.deleted_at !== null || !restaurant.is_published)
        throw missing();
      const categories = await this.categories.listActiveInRestaurant(restaurant._id);
      const items = await this.items.listPublicInCategories(
        restaurant._id,
        categories.map((category) => category._id),
      );
      const hasSaleableItems = items.some(
        (item) => item.is_available && Number.isSafeInteger(item.base_price) && item.base_price > 0,
      );
      const ordering = evaluateReceiving({
        channel: 'qr',
        isPublished: restaurant.is_published,
        acceptsOrders: restaurant.accepts_orders,
        platformStatus: restaurant.platform_status,
        hasSaleableItems,
      });
      return {
        restaurant: toPublicRestaurantResponse(restaurant, ordering),
        categories: categories.map(toPublicCategoryResponse),
        items: items.map(toPublicMenuItemResponse),
      };
    });
  }

  private async readable(context: RestaurantAccessContext): Promise<RestaurantRecord> {
    const restaurant = await this.restaurants.findById(new Types.ObjectId(context.restaurantId));
    if (!restaurant || (restaurant.deleted_at !== null && context.role !== 'owner'))
      throw missing();
    return restaurant;
  }

  private async writable(
    actor: AuthActor,
    context: RestaurantAccessContext,
    capability: RestaurantCapability,
    session: ClientSession,
  ): Promise<Types.ObjectId> {
    const restaurantId = new Types.ObjectId(context.restaurantId);
    await this.access.resolve(actor, restaurantId, [capability], session);
    if (!(await this.restaurants.touchActive(restaurantId, session))) throw archived();
    return restaurantId;
  }

  private async mutableItem(
    id: Types.ObjectId,
    restaurantId: Types.ObjectId,
    session: ClientSession,
  ): Promise<MenuItemRecord> {
    const item = await this.items.findByIdInRestaurant(id, restaurantId, session);
    if (!item) throw missing();
    if (item.deleted_at !== null)
      throw new ApiException(409, ERROR_CODES.CONFLICT, 'Menu item is archived.', {
        reason: 'ITEM_ARCHIVED',
      });
    return item;
  }

  private async database<T>(operation: () => Promise<T>): Promise<T> {
    try {
      return await operation();
    } catch (error: unknown) {
      if (error instanceof ApiException) throw error;
      throw new ApiException(503, ERROR_CODES.INTERNAL, 'Menu service is unavailable.', {
        reason: 'DEPENDENCY_UNAVAILABLE',
      });
    }
  }
}
