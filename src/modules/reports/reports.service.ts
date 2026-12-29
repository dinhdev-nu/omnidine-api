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
import { reportRange } from './domain/report-period';
import type { ReportRangeQueryDto } from './dto/report-range-query.dto';

export interface ReportRangeResponse {
  restaurant_id: string;
  from: string;
  to: string;
  timezone: typeof BUSINESS_TIMEZONE;
  currency: typeof APP_CURRENCY;
  days: ReportDay[];
}

interface ReportDay {
  date: string;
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

  async range(
    actor: AuthActor,
    restaurantId: Types.ObjectId,
    query: ReportRangeQueryDto,
  ): Promise<ReportRangeResponse> {
    const period = reportRange(query.from, query.to);
    if (!period)
      throw new ApiException(400, ERROR_CODES.VALIDATION, 'Invalid report range.', {
        reason: 'INVALID_PAYLOAD',
      });
    try {
      return await this.transactions.run<ReportRangeResponse>(async (session) => {
        await this.access.resolve(actor, restaurantId, ['reports:read'], session);
        const collected = await this.payments.aggregateCompletedInPeriod(
          restaurantId,
          period.start,
          period.end,
          session,
        );
        const cancelled = await this.orders.aggregateCancelledInPeriod(
          restaurantId,
          period.start,
          period.end,
          session,
        );
        const paymentsByDay = new Map(collected.map((row) => [row.date, row]));
        const cancelledByDay = new Map(cancelled.map((row) => [row._id, row.count]));
        return {
          restaurant_id: restaurantId.toHexString(),
          from: query.from,
          to: query.to,
          timezone: BUSINESS_TIMEZONE,
          currency: APP_CURRENCY,
          days: period.dates.map((date) => {
            const totals = paymentsByDay.get(date);
            return {
              date,
              total_collected: totals?.totalCollected ?? 0,
              cash_collected: totals?.cashCollected ?? 0,
              bank_collected: totals?.bankCollected ?? 0,
              paid_order_count: totals?.paidOrderCount ?? 0,
              discount_total: totals?.discountTotal ?? 0,
              cancelled_order_count: cancelledByDay.get(date) ?? 0,
            };
          }),
        };
      });
    } catch (error: unknown) {
      if (error instanceof ApiException) throw error;
      throw new ApiException(503, ERROR_CODES.INTERNAL, 'Report service is unavailable.', {
        reason: 'DEPENDENCY_UNAVAILABLE',
      });
    }
  }
}
