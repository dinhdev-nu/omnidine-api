import { Injectable } from '@nestjs/common';
import { Types } from 'mongoose';
import { ERROR_CODES } from 'src/infrastructure/http/constants/error-codes';
import { ApiException } from 'src/infrastructure/http/exceptions/api.exception';
import type { AuthActor } from 'src/modules/auth/types/auth.types';
import { OrderRepository } from 'src/modules/orders/persistence/order.repository';
import { RestaurantAccessService } from 'src/modules/restaurants/access/restaurant-access.service';
import type { ListPaymentsQueryDto } from './dto/list-payments-query.dto';
import { toPaymentResponse } from './payment-response.mapper';
import type { PaymentResponse } from './payment-response.mapper';
import { PaymentRepository } from './persistence/payment.repository';

export interface PaymentPageResponse {
  data: PaymentResponse[];
  pagination: { page: number; limit: number; total: number; total_pages: number };
}

function missingPaymentResource(): ApiException {
  return new ApiException(404, ERROR_CODES.NOT_FOUND, 'Payment resource not found.');
}

@Injectable()
export class PaymentsService {
  constructor(
    private readonly payments: PaymentRepository,
    private readonly orders: OrderRepository,
    private readonly access: RestaurantAccessService,
  ) {}

  async list(
    actor: AuthActor,
    restaurantId: Types.ObjectId,
    query: ListPaymentsQueryDto,
  ): Promise<PaymentPageResponse> {
    return this.database(async () => {
      await this.access.resolve(actor, restaurantId, ['payments:read']);
      const orderId = query.order_id === undefined ? undefined : new Types.ObjectId(query.order_id);
      if (orderId && !(await this.orders.findByIdInRestaurant(orderId, restaurantId)))
        throw missingPaymentResource();
      // The fixed business timezone is Asia/Ho_Chi_Minh (UTC+07:00, without DST).
      const processedFrom =
        query.date === undefined ? undefined : new Date(`${query.date}T00:00:00+07:00`);
      const processedBefore =
        processedFrom === undefined ? undefined : new Date(processedFrom.getTime() + 86_400_000);
      const page = await this.payments.listInRestaurant(restaurantId, {
        page: query.page,
        limit: query.limit,
        orderId,
        method: query.method,
        processedFrom,
        processedBefore,
      });
      return {
        data: page.records.map(toPaymentResponse),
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
    paymentId: Types.ObjectId,
  ): Promise<PaymentResponse> {
    return this.database(async () => {
      await this.access.resolve(actor, restaurantId, ['payments:read']);
      const payment = await this.payments.findByIdInRestaurant(paymentId, restaurantId);
      if (!payment) throw missingPaymentResource();
      return toPaymentResponse(payment);
    });
  }

  private async database<T>(operation: () => Promise<T>): Promise<T> {
    try {
      return await operation();
    } catch (error: unknown) {
      if (error instanceof ApiException) throw error;
      throw new ApiException(503, ERROR_CODES.INTERNAL, 'Payment query service is unavailable.', {
        reason: 'DEPENDENCY_UNAVAILABLE',
      });
    }
  }
}
