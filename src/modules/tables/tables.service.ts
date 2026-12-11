import { Injectable } from '@nestjs/common';
import { Types } from 'mongoose';
import type { ClientSession } from 'mongoose';
import { randomUUID } from 'node:crypto';
import { ERROR_CODES } from 'src/infrastructure/http/constants/error-codes';
import { ApiException } from 'src/infrastructure/http/exceptions/api.exception';
import { MongoTransactionService } from 'src/infrastructure/mongo/mongo-transaction.service';
import type { AuthActor } from 'src/modules/auth/types/auth.types';
import { MenuItemRepository } from 'src/modules/menu/persistence/menu-item.repository';
import { toOrderResponse } from 'src/modules/orders/mappers/order-response.mapper';
import { OrderRepository } from 'src/modules/orders/persistence/order.repository';
import { RestaurantAccessService } from 'src/modules/restaurants/access/restaurant-access.service';
import { evaluateReceiving } from 'src/modules/restaurants/domain/receiving-policy';
import { RestaurantRepository } from 'src/modules/restaurants/persistence/restaurant.repository';
import { toPublicRestaurantResponse } from 'src/modules/restaurants/restaurant-response.mapper';
import type { CreateTableDto } from './dto/create-table.dto';
import type { ListTablesQueryDto } from './dto/list-tables-query.dto';
import type { UpdateTableDto } from './dto/update-table.dto';
import { TableRepository } from './persistence/table.repository';
import type { TableRecord } from './persistence/table.schema';
import { toPublicTableContext, toTableResponse } from './table-response.mapper';
import type {
  ActiveOrderResponse,
  PublicTableContextResponse,
  TablePageResponse,
  TableResponse,
} from './table-response.mapper';

function missingTable(): ApiException {
  return new ApiException(404, ERROR_CODES.NOT_FOUND, 'Table not found.');
}
function conflict(reason: string): ApiException {
  return new ApiException(409, ERROR_CODES.CONFLICT, 'Table state has changed.', { reason });
}

@Injectable()
export class TablesService {
  constructor(
    private readonly tables: TableRepository,
    private readonly orders: OrderRepository,
    private readonly restaurants: RestaurantRepository,
    private readonly menu: MenuItemRepository,
    private readonly access: RestaurantAccessService,
    private readonly transactions: MongoTransactionService,
  ) {}

  async create(
    actor: AuthActor,
    restaurantId: Types.ObjectId,
    dto: CreateTableDto,
  ): Promise<TableResponse> {
    return this.database(() =>
      this.transactions.run(async (session) => {
        await this.writable(actor, restaurantId, session);
        const table = await this.tables.create(
          {
            restaurantId,
            tableNumber: dto.table_number,
            name: dto.name,
            capacity: dto.capacity,
            notes: dto.notes,
            qrCode: randomUUID(),
          },
          session,
        );
        return toTableResponse(table);
      }),
    );
  }

  async list(
    actor: AuthActor,
    restaurantId: Types.ObjectId,
    query: ListTablesQueryDto,
  ): Promise<TablePageResponse> {
    return this.database(async () => {
      await this.access.resolve(actor, restaurantId, ['tables:read']);
      const result = await this.tables.listInRestaurant(restaurantId, query);
      return {
        data: result.records.map(toTableResponse),
        pagination: {
          page: query.page,
          limit: query.limit,
          total: result.total,
          total_pages: Math.ceil(result.total / query.limit),
        },
      };
    });
  }

  async get(
    actor: AuthActor,
    restaurantId: Types.ObjectId,
    tableId: Types.ObjectId,
  ): Promise<TableResponse> {
    return this.database(async () => {
      await this.access.resolve(actor, restaurantId, ['tables:read']);
      return toTableResponse(await this.table(tableId, restaurantId));
    });
  }

  async update(
    actor: AuthActor,
    restaurantId: Types.ObjectId,
    tableId: Types.ObjectId,
    dto: UpdateTableDto,
  ): Promise<TableResponse> {
    if (Object.keys(dto).length === 0)
      throw new ApiException(400, ERROR_CODES.VALIDATION, 'At least one table field is required.', {
        reason: 'INVALID_PAYLOAD',
      });
    return this.database(() =>
      this.transactions.run(async (session) => {
        await this.writable(actor, restaurantId, session);
        const updated = await this.tables.patchMetadata(tableId, restaurantId, dto, session);
        if (!updated) throw missingTable();
        return toTableResponse(updated);
      }),
    );
  }

  async setActive(
    actor: AuthActor,
    restaurantId: Types.ObjectId,
    tableId: Types.ObjectId,
    isActive: boolean,
  ): Promise<TableResponse> {
    return this.database(() =>
      this.transactions.run(async (session) => {
        await this.writable(actor, restaurantId, session);
        const current = await this.table(tableId, restaurantId, session);
        if (current.status !== 'available' || current.active_order_id !== null)
          throw conflict('TABLE_BUSY');
        const updated = await this.tables.setActiveIfAvailable(
          tableId,
          restaurantId,
          isActive,
          session,
        );
        if (!updated) throw conflict('TABLE_BUSY');
        return toTableResponse(updated);
      }),
    );
  }

  async rotateQr(
    actor: AuthActor,
    restaurantId: Types.ObjectId,
    tableId: Types.ObjectId,
    expectedQrCode: string,
  ): Promise<TableResponse> {
    return this.database(() =>
      this.transactions.run(async (session) => {
        await this.writable(actor, restaurantId, session);
        await this.table(tableId, restaurantId, session);
        const updated = await this.tables.rotateQrIfMatches(
          tableId,
          restaurantId,
          expectedQrCode,
          randomUUID(),
          session,
        );
        if (!updated) throw conflict('STALE_QR');
        return toTableResponse(updated);
      }),
    );
  }

  async activeOrder(
    actor: AuthActor,
    restaurantId: Types.ObjectId,
    tableId: Types.ObjectId,
  ): Promise<ActiveOrderResponse> {
    return this.database(() =>
      this.transactions.run(async (session) => {
        // A checkout may release the pointer while polling; read both records from one snapshot.
        await this.access.resolve(actor, restaurantId, ['tables:read'], session);
        const table = await this.table(tableId, restaurantId, session);
        if (table.active_order_id === null) {
          if (table.status !== 'available') throw conflict('TABLE_ORDER_MISMATCH');
          return { order: null };
        }
        if (table.status !== 'occupied') throw conflict('TABLE_ORDER_MISMATCH');
        const order = await this.orders.findOpenByIdInTable(
          table.active_order_id,
          restaurantId,
          tableId,
          session,
        );
        if (!order) throw conflict('TABLE_ORDER_MISMATCH');
        return { order: toOrderResponse(order) };
      }),
    );
  }

  async scan(qrCode: string): Promise<PublicTableContextResponse> {
    return this.database(async () => {
      const table = await this.tables.findByQr(qrCode);
      if (!table) throw missingTable();
      const restaurant = await this.restaurants.findById(table.restaurant_id);
      if (!restaurant || restaurant.deleted_at !== null || !restaurant.is_published)
        throw missingTable();
      const input = {
        channel: 'qr' as const,
        isPublished: restaurant.is_published,
        acceptsOrders: restaurant.accepts_orders,
        platformStatus: restaurant.platform_status,
        hasSaleableItems: await this.menu.hasSaleableItems(restaurant._id),
      };
      const ordering = evaluateReceiving(input);
      return toPublicTableContext(
        table,
        toPublicRestaurantResponse(restaurant, ordering),
        evaluateReceiving({
          ...input,
          table: {
            isActive: table.is_active,
            isAvailable: table.status === 'available' && table.active_order_id === null,
          },
        }),
      );
    });
  }

  private async writable(
    actor: AuthActor,
    restaurantId: Types.ObjectId,
    session: ClientSession,
  ): Promise<void> {
    await this.access.resolve(actor, restaurantId, ['tables:manage'], session);
    if (!(await this.restaurants.touchActive(restaurantId, session)))
      throw conflict('RESTAURANT_ARCHIVED');
  }

  private async table(
    tableId: Types.ObjectId,
    restaurantId: Types.ObjectId,
    session?: ClientSession,
  ): Promise<TableRecord> {
    const table = await this.tables.findInRestaurant(tableId, restaurantId, session);
    if (!table) throw missingTable();
    return table;
  }

  private async database<T>(operation: () => Promise<T>): Promise<T> {
    try {
      return await operation();
    } catch (error: unknown) {
      if (error instanceof ApiException) throw error;
      if (typeof error === 'object' && error !== null && 'code' in error && error.code === 11000)
        throw conflict('TABLE_NUMBER_EXISTS');
      throw new ApiException(503, ERROR_CODES.INTERNAL, 'Table service is unavailable.', {
        reason: 'DEPENDENCY_UNAVAILABLE',
      });
    }
  }
}
