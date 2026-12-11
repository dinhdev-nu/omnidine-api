import { Injectable } from '@nestjs/common';
import { Types } from 'mongoose';
import { ERROR_CODES } from 'src/infrastructure/http/constants/error-codes';
import { ApiException } from 'src/infrastructure/http/exceptions/api.exception';
import type { AuthActor } from 'src/modules/auth/types/auth.types';
import { RestaurantAccessService } from 'src/modules/restaurants/access/restaurant-access.service';
import { TableRepository } from 'src/modules/tables/persistence/table.repository';
import type { ListOrdersQueryDto } from '../dto/list-orders-query.dto';
import { toOrderResponse } from '../mappers/order-response.mapper';
import type { OrderResponse } from '../mappers/order-response.mapper';
import { OrderRepository } from '../persistence/order.repository';

export interface OrderPageResponse {
  data: OrderResponse[];
  pagination: { page: number; limit: number; total: number; total_pages: number };
}

function missingOrderResource(): ApiException {
  return new ApiException(404, ERROR_CODES.NOT_FOUND, 'Order resource not found.');
}

@Injectable()
export class OrderQueryService {
  constructor(
    private readonly orders: OrderRepository,
    private readonly tables: TableRepository,
    private readonly access: RestaurantAccessService,
  ) {}

  async list(
    actor: AuthActor,
    restaurantId: Types.ObjectId,
    query: ListOrdersQueryDto,
  ): Promise<OrderPageResponse> {
    return this.database(async () => {
      await this.access.resolve(actor, restaurantId, ['orders:read']);
      const tableId = query.table_id === undefined ? undefined : new Types.ObjectId(query.table_id);
      if (tableId && !(await this.tables.findInRestaurant(tableId, restaurantId)))
        throw missingOrderResource();
      // The system business timezone is fixed to Asia/Ho_Chi_Minh (UTC+07:00, no DST).
      const createdFrom =
        query.date === undefined ? undefined : new Date(`${query.date}T00:00:00+07:00`);
      const createdBefore =
        createdFrom === undefined ? undefined : new Date(createdFrom.getTime() + 86_400_000);
      const page = await this.orders.listInRestaurant(restaurantId, {
        page: query.page,
        limit: query.limit,
        status: query.status,
        orderType: query.order_type,
        tableId,
        createdFrom,
        createdBefore,
        requestId: query.request_id,
      });
      return {
        data: page.records.map(toOrderResponse),
        pagination: {
          page: query.page,
          limit: query.limit,
          total: page.total,
          total_pages: Math.ceil(page.total / query.limit),
        },
      };
    });
  }

  async get(
    actor: AuthActor,
    restaurantId: Types.ObjectId,
    orderId: Types.ObjectId,
  ): Promise<OrderResponse> {
    return this.database(async () => {
      await this.access.resolve(actor, restaurantId, ['orders:read']);
      const order = await this.orders.findByIdInRestaurant(orderId, restaurantId);
      if (!order) throw missingOrderResource();
      return toOrderResponse(order);
    });
  }

  private async database<T>(operation: () => Promise<T>): Promise<T> {
    try {
      return await operation();
    } catch (error: unknown) {
      if (error instanceof ApiException) throw error;
      throw new ApiException(503, ERROR_CODES.INTERNAL, 'Order query service is unavailable.', {
        reason: 'DEPENDENCY_UNAVAILABLE',
      });
    }
  }
}
