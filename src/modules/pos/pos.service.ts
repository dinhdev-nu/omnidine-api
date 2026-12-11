import { Injectable } from '@nestjs/common';
import { ERROR_CODES } from 'src/infrastructure/http/constants/error-codes';
import { ApiException } from 'src/infrastructure/http/exceptions/api.exception';
import type { AuthActor } from 'src/modules/auth/types/auth.types';
import { toCategoryResponse, toMenuItemResponse } from 'src/modules/menu/menu-response.mapper';
import type { CategoryResponse, MenuItemResponse } from 'src/modules/menu/menu-response.mapper';
import { MenuCategoryRepository } from 'src/modules/menu/persistence/menu-category.repository';
import { MenuItemRepository } from 'src/modules/menu/persistence/menu-item.repository';
import { RestaurantAccessService } from 'src/modules/restaurants/access/restaurant-access.service';
import type { RestaurantRole } from 'src/modules/restaurants/access/restaurant-access.types';
import { evaluateReceiving } from 'src/modules/restaurants/domain/receiving-policy';
import type { OrderingResult } from 'src/modules/restaurants/domain/receiving-policy';
import { RestaurantRepository } from 'src/modules/restaurants/persistence/restaurant.repository';
import { toRestaurantResponse } from 'src/modules/restaurants/restaurant-response.mapper';
import type { RestaurantResponse } from 'src/modules/restaurants/restaurant-response.mapper';
import { TableRepository } from 'src/modules/tables/persistence/table.repository';
import { toTableResponse } from 'src/modules/tables/table-response.mapper';
import type { TableResponse } from 'src/modules/tables/table-response.mapper';

const OWNER_CAPABILITIES = [
  'manage_restaurant',
  'manage_menu',
  'toggle_availability',
  'manage_tables',
  'manage_staff',
  'operate_orders',
  'checkout',
  'view_report',
] as const;

type PosCapability = (typeof OWNER_CAPABILITIES)[number];

const STAFF_CAPABILITIES: readonly PosCapability[] = [
  'toggle_availability',
  'operate_orders',
  'checkout',
];

export interface PosInitResponse {
  restaurant: RestaurantResponse;
  role: RestaurantRole;
  membership_id: string | null;
  capabilities: PosCapability[];
  receiving: OrderingResult;
  categories: CategoryResponse[];
  items: MenuItemResponse[];
  tables: TableResponse[];
}

@Injectable()
export class PosService {
  constructor(
    private readonly restaurants: RestaurantRepository,
    private readonly access: RestaurantAccessService,
    private readonly categories: MenuCategoryRepository,
    private readonly items: MenuItemRepository,
    private readonly tables: TableRepository,
  ) {}

  async init(actor: AuthActor, slug: string): Promise<PosInitResponse> {
    try {
      const restaurant = await this.restaurants.findBySlug(slug);
      if (!restaurant) throw new ApiException(404, ERROR_CODES.NOT_FOUND, 'Restaurant not found.');
      // The slug resolves the same tenant that ownership/membership authorization checks.
      const context = await this.access.resolve(actor, restaurant._id, ['operations:access']);
      const categories = await this.categories.listActiveInRestaurant(restaurant._id);
      const [items, tables] = await Promise.all([
        this.items.listPublicInCategories(
          restaurant._id,
          categories.map((category) => category._id),
        ),
        this.tables.listActiveInRestaurant(restaurant._id),
      ]);
      const hasSaleableItems = items.some(
        (item) => item.is_available && Number.isSafeInteger(item.base_price) && item.base_price > 0,
      );
      return {
        restaurant: toRestaurantResponse(restaurant),
        role: context.role,
        membership_id: context.membershipId,
        capabilities: [...(context.role === 'owner' ? OWNER_CAPABILITIES : STAFF_CAPABILITIES)],
        receiving: evaluateReceiving({
          channel: 'pos',
          isPublished: restaurant.is_published,
          acceptsOrders: restaurant.accepts_orders,
          platformStatus: restaurant.platform_status,
          hasSaleableItems,
        }),
        categories: categories.map(toCategoryResponse),
        items: items.map(toMenuItemResponse),
        tables: tables.map(toTableResponse),
      };
    } catch (error: unknown) {
      if (error instanceof ApiException) throw error;
      throw new ApiException(503, ERROR_CODES.INTERNAL, 'POS initialization is unavailable.', {
        reason: 'DEPENDENCY_UNAVAILABLE',
      });
    }
  }
}
