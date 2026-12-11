import { Injectable } from '@nestjs/common';
import { Types } from 'mongoose';
import { APP_CURRENCY, BUSINESS_TIMEZONE } from 'src/config/business.constants';
import { ERROR_CODES } from 'src/infrastructure/http/constants/error-codes';
import { ApiException } from 'src/infrastructure/http/exceptions/api.exception';
import { MongoTransactionService } from 'src/infrastructure/mongo/mongo-transaction.service';
import type { AuthActor } from 'src/modules/auth/types/auth.types';
import { OrderRepository } from 'src/modules/orders/persistence/order.repository';
import { PaymentRepository } from 'src/modules/payments/persistence/payment.repository';
import { RestaurantAccessService } from 'src/modules/restaurants/access/restaurant-access.service';
import { reportPeriod } from './domain/report-period';
import type { DailyReportQueryDto } from './dto/daily-report-query.dto';

export interface DailyReportResponse {
  restaurant_id: string;
  date: string;
  timezone: typeof BUSINESS_TIMEZONE;
  currency: typeof APP_CURRENCY;
  total_collected: number;
  cash_collected: number;
  bank_collected: number;
  paid_order_count: number;
  discount_total: number;
  cancelled_order_count: number;
}

@Injectable()
export class ReportsService {
  constructor(
    private readonly payments: PaymentRepository,
    private readonly orders: OrderRepository,
    private readonly access: RestaurantAccessService,
    private readonly transactions: MongoTransactionService,
  ) {}

  async daily(
    actor: AuthActor,
    restaurantId: Types.ObjectId,
    query: DailyReportQueryDto,
  ): Promise<DailyReportResponse> {
    const period = reportPeriod(query.date);
    if (!period)
      throw new ApiException(400, ERROR_CODES.VALIDATION, 'Invalid report date.', {
        reason: 'INVALID_PAYLOAD',
      });
    try {
      return await this.transactions.run<DailyReportResponse>(async (session) => {
        await this.access.resolve(actor, restaurantId, ['reports:read'], session);
        const collected = await this.payments.aggregateCompletedInPeriod(
          restaurantId,
          period.start,
          period.end,
          session,
        );
        const cancelled = await this.orders.countCancelledInPeriod(
          restaurantId,
          period.start,
          period.end,
          session,
        );
        return {
          restaurant_id: restaurantId.toHexString(),
          date: query.date,
          timezone: BUSINESS_TIMEZONE,
          currency: APP_CURRENCY,
          total_collected: collected.totalCollected,
          cash_collected: collected.cashCollected,
          bank_collected: collected.bankCollected,
          paid_order_count: collected.paidOrderCount,
          discount_total: collected.discountTotal,
          cancelled_order_count: cancelled,
        };
      });
    } catch (error: unknown) {
      if (error instanceof ApiException) throw error;
      throw new ApiException(503, ERROR_CODES.INTERNAL, 'Daily report service is unavailable.', {
        reason: 'DEPENDENCY_UNAVAILABLE',
      });
    }
  }
}
