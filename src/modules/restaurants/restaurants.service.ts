import { Injectable } from '@nestjs/common';
import { Types } from 'mongoose';
import { ERROR_CODES } from 'src/infrastructure/http/constants/error-codes';
import { ApiException } from 'src/infrastructure/http/exceptions/api.exception';
import { MongoTransactionService } from 'src/infrastructure/mongo/mongo-transaction.service';
import { hasCodePointLength } from 'src/infrastructure/validation/code-point-length';
import { MenuItemRepository } from 'src/modules/menu/persistence/menu-item.repository';
import { OrderRepository } from 'src/modules/orders/persistence/order.repository';
import { rateUnits } from 'src/modules/orders/domain/order-totals';
import { isValidOperatingHours } from './domain/operating-hours';
import { evaluateReceiving } from './domain/receiving-policy';
import type { CreateRestaurantDto } from './dto/create-restaurant.dto';
import type { ListRestaurantsQueryDto } from './dto/list-restaurants-query.dto';
import type { UpdateRestaurantDto } from './dto/update-restaurant.dto';
import { RestaurantRepository } from './persistence/restaurant.repository';
import type { RestaurantProfileChanges } from './persistence/restaurant.repository';
import type { RestaurantRecord } from './persistence/restaurant.schema';
import { toPublicRestaurantResponse, toRestaurantResponse } from './restaurant-response.mapper';
import type {
  PublicRestaurantResponse,
  RestaurantPageResponse,
  RestaurantResponse,
} from './restaurant-response.mapper';
import { RESTAURANT_LIMITS } from './restaurant.constants';

function missingRestaurant(): ApiException {
  return new ApiException(404, ERROR_CODES.NOT_FOUND, 'Restaurant not found.');
}

function archivedRestaurant(): ApiException {
  return new ApiException(409, ERROR_CODES.CONFLICT, 'Restaurant is archived.', {
    reason: 'RESTAURANT_ARCHIVED',
  });
}

@Injectable()
export class RestaurantsService {
  constructor(
    private readonly restaurants: RestaurantRepository,
    private readonly menu: MenuItemRepository,
    private readonly orders: OrderRepository,
    private readonly transactions: MongoTransactionService,
  ) {}

  async create(userId: string, dto: CreateRestaurantDto): Promise<RestaurantResponse> {
    try {
      return toRestaurantResponse(
        await this.restaurants.createOwned({
          ownerId: new Types.ObjectId(userId),
          name: dto.name,
          slug: dto.slug,
          address: dto.address,
          city: dto.city,
          phone: dto.phone,
          description: dto.description,
        }),
      );
    } catch (error: unknown) {
      if (typeof error === 'object' && error !== null && 'code' in error && error.code === 11000) {
        throw new ApiException(409, ERROR_CODES.CONFLICT, 'Restaurant slug is already in use.');
      }
      throw this.unavailable();
    }
  }

  async checkSlug(slug: string): Promise<{ slug: string; available: boolean }> {
    return { slug, available: !(await this.database(() => this.restaurants.findBySlug(slug))) };
  }

  async getPublic(slug: string): Promise<PublicRestaurantResponse> {
    return this.database(async () => {
      const restaurant = await this.restaurants.findBySlug(slug);
      if (!restaurant || restaurant.deleted_at !== null || !restaurant.is_published)
        throw missingRestaurant();
      const hasSaleableItems = await this.menu.hasSaleableItems(restaurant._id);
      return toPublicRestaurantResponse(
        restaurant,
        evaluateReceiving({
          channel: 'qr',
          isPublished: restaurant.is_published,
          acceptsOrders: restaurant.accepts_orders,
          platformStatus: restaurant.platform_status,
          hasSaleableItems,
        }),
      );
    });
  }

  async listOwned(userId: string, query: ListRestaurantsQueryDto): Promise<RestaurantPageResponse> {
    const result = await this.database(() =>
      this.restaurants.listOwned(
        new Types.ObjectId(userId),
        query.page,
        query.limit,
        query.archived,
      ),
    );
    return {
      data: result.records.map(toRestaurantResponse),
      pagination: {
        page: query.page,
        limit: query.limit,
        total: result.total,
        total_pages: Math.ceil(result.total / query.limit),
      },
    };
  }

  async get(userId: string, id: Types.ObjectId): Promise<RestaurantResponse> {
    return toRestaurantResponse(await this.owned(id, new Types.ObjectId(userId)));
  }

  async update(
    userId: string,
    id: Types.ObjectId,
    dto: UpdateRestaurantDto,
  ): Promise<RestaurantResponse> {
    if (Object.keys(dto).length === 0) {
      throw new ApiException(
        400,
        ERROR_CODES.VALIDATION,
        'At least one restaurant field is required.',
        {
          reason: 'INVALID_PAYLOAD',
        },
      );
    }
    const ownerId = new Types.ObjectId(userId);
    const current = await this.owned(id, ownerId);
    if (current.deleted_at) throw archivedRestaurant();
    this.validateProfile({ ...current, ...dto });
    const changes: RestaurantProfileChanges = {
      name: dto.name,
      address: dto.address,
      city: dto.city,
      phone: dto.phone,
      description: dto.description,
      operatingHours: dto.operating_hours,
      taxRate: dto.tax_rate,
      serviceChargeRate: dto.service_charge_rate,
    };
    const result = await this.database(() =>
      this.restaurants.patchOwnedActive(id, ownerId, changes),
    );
    if (!result) throw archivedRestaurant();
    return toRestaurantResponse(result);
  }

  async setPublication(
    userId: string,
    id: Types.ObjectId,
    isPublished: boolean,
  ): Promise<RestaurantResponse> {
    const ownerId = new Types.ObjectId(userId);
    const current = await this.owned(id, ownerId);
    if (current.deleted_at) throw archivedRestaurant();
    if (isPublished) await this.assertSaleable(current);
    const result = await this.database(() =>
      this.restaurants.setPublicationOwnedActive(id, ownerId, isPublished),
    );
    if (!result) throw archivedRestaurant();
    return toRestaurantResponse(result);
  }

  async setReceiving(
    userId: string,
    id: Types.ObjectId,
    acceptsOrders: boolean,
  ): Promise<RestaurantResponse> {
    const ownerId = new Types.ObjectId(userId);
    const current = await this.owned(id, ownerId);
    if (current.deleted_at) throw archivedRestaurant();
    if (acceptsOrders) await this.assertSaleable(current);
    const result = await this.database(() =>
      this.restaurants.setReceivingOwnedActive(id, ownerId, acceptsOrders),
    );
    if (!result) throw archivedRestaurant();
    return toRestaurantResponse(result);
  }

  async archive(userId: string, id: Types.ObjectId): Promise<RestaurantResponse> {
    const ownerId = new Types.ObjectId(userId);
    const record = await this.database(() =>
      this.transactions.run(async (session) => {
        const current = await this.restaurants.findOwned(id, ownerId, session);
        if (!current) throw missingRestaurant();
        if (current.deleted_at) throw archivedRestaurant();
        // The same revision write is required by order creation and membership activation.
        if (!(await this.restaurants.touchActive(id, session))) throw archivedRestaurant();
        if (await this.orders.hasOpenOrders(id, session)) {
          throw new ApiException(409, ERROR_CODES.CONFLICT, 'Restaurant still has open orders.', {
            reason: 'OPEN_ORDERS',
          });
        }
        const archived = await this.restaurants.archiveOwnedActive(
          id,
          ownerId,
          new Date(),
          session,
        );
        if (!archived) throw archivedRestaurant();
        return archived;
      }),
    );
    return toRestaurantResponse(record);
  }

  private async owned(id: Types.ObjectId, ownerId: Types.ObjectId): Promise<RestaurantRecord> {
    const record = await this.database(() => this.restaurants.findOwned(id, ownerId));
    if (!record) throw missingRestaurant();
    return record;
  }

  private validateProfile(
    record: Pick<
      RestaurantRecord,
      | 'name'
      | 'address'
      | 'city'
      | 'phone'
      | 'description'
      | 'operating_hours'
      | 'tax_rate'
      | 'service_charge_rate'
    >,
  ): void {
    if (
      !hasCodePointLength(record.name, 1, RESTAURANT_LIMITS.name) ||
      !hasCodePointLength(record.address, 1, RESTAURANT_LIMITS.address) ||
      !hasCodePointLength(record.city, 1, RESTAURANT_LIMITS.city) ||
      (record.phone !== null && !hasCodePointLength(record.phone, 0, RESTAURANT_LIMITS.phone)) ||
      (record.description !== null &&
        !hasCodePointLength(record.description, 0, RESTAURANT_LIMITS.description)) ||
      (record.operating_hours !== null && !isValidOperatingHours(record.operating_hours)) ||
      rateUnits(record.tax_rate) === undefined ||
      rateUnits(record.service_charge_rate) === undefined
    ) {
      throw new ApiException(400, ERROR_CODES.VALIDATION, 'Invalid restaurant configuration.', {
        reason: 'INVALID_PAYLOAD',
      });
    }
  }

  private async assertSaleable(record: RestaurantRecord): Promise<void> {
    this.validateProfile(record);
    if (!(await this.database(() => this.menu.hasSaleableItems(record._id)))) {
      throw new ApiException(409, ERROR_CODES.CONFLICT, 'Restaurant has no saleable items.', {
        reason: 'NO_SALEABLE_ITEMS',
      });
    }
  }

  private unavailable(): ApiException {
    return new ApiException(503, ERROR_CODES.INTERNAL, 'Restaurant service is unavailable.', {
      reason: 'DEPENDENCY_UNAVAILABLE',
    });
  }

  private async database<T>(operation: () => Promise<T>): Promise<T> {
    try {
      return await operation();
    } catch (error: unknown) {
      if (error instanceof ApiException) throw error;
      throw this.unavailable();
    }
  }
}
