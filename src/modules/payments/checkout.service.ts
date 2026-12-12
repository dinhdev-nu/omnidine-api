import { Injectable } from '@nestjs/common';
import { Types } from 'mongoose';
import type { ClientSession } from 'mongoose';
import { ERROR_CODES } from 'src/infrastructure/http/constants/error-codes';
import { ApiException } from 'src/infrastructure/http/exceptions/api.exception';
import { AppLoggerService } from 'src/infrastructure/logging/logger.service';
import { MongoTransactionService } from 'src/infrastructure/mongo/mongo-transaction.service';
import type { AuthActor } from 'src/modules/auth/types/auth.types';
import { canCheckoutOrder } from 'src/modules/orders/domain/order-policy';
import { calculateOrderTotals } from 'src/modules/orders/domain/order-totals';
import { toOrderResponse } from 'src/modules/orders/mappers/order-response.mapper';
import type { OrderResponse } from 'src/modules/orders/mappers/order-response.mapper';
import { OrderRepository } from 'src/modules/orders/persistence/order.repository';
import type { OrderRecord } from 'src/modules/orders/persistence/order.schema';
import { RestaurantAccessService } from 'src/modules/restaurants/access/restaurant-access.service';
import { RestaurantRepository } from 'src/modules/restaurants/persistence/restaurant.repository';
import { TableRepository } from 'src/modules/tables/persistence/table.repository';
import { toTableResponse } from 'src/modules/tables/table-response.mapper';
import type { TableResponse } from 'src/modules/tables/table-response.mapper';
import { UserRepository } from 'src/modules/users/persistence/user.repository';
import { buildCheckoutPayment, checkoutFingerprint, paymentNumber } from './checkout-payment';
import type { CheckoutDto } from './dto/checkout.dto';
import { toPaymentResponse } from './payment-response.mapper';
import type { PaymentResponse } from './payment-response.mapper';
import { PaymentRepository } from './persistence/payment.repository';
import type { PaymentRecord } from './persistence/payment.schema';

export interface CheckoutResponse {
  payment: PaymentResponse;
  order: OrderResponse;
  table: TableResponse | null;
  idempotent: boolean;
}

function conflict(reason: string, currentVersion?: number): ApiException {
  return new ApiException(409, ERROR_CODES.CONFLICT, 'Checkout conditions changed.', {
    reason,
    ...(currentVersion === undefined ? {} : { current_version: currentVersion }),
  });
}

function missing(): ApiException {
  return new ApiException(404, ERROR_CODES.NOT_FOUND, 'Checkout scope not found.');
}

function unavailable(reason: 'RESULT_UNKNOWN' | 'DEPENDENCY_UNAVAILABLE'): ApiException {
  return new ApiException(
    503,
    ERROR_CODES.INTERNAL,
    'Checkout is unavailable; recover this attempt.',
    {
      reason,
    },
  );
}

function duplicateField(error: unknown, field: string): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    error.code === 11000 &&
    'keyPattern' in error &&
    typeof error.keyPattern === 'object' &&
    error.keyPattern !== null &&
    field in error.keyPattern &&
    Reflect.get(error.keyPattern, field) === 1
  );
}

function unknownCommit(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'errorLabels' in error &&
    Array.isArray(error.errorLabels) &&
    error.errorLabels.includes('UnknownTransactionCommitResult')
  );
}

@Injectable()
export class CheckoutService {
  constructor(
    private readonly payments: PaymentRepository,
    private readonly orders: OrderRepository,
    private readonly tables: TableRepository,
    private readonly restaurants: RestaurantRepository,
    private readonly users: UserRepository,
    private readonly access: RestaurantAccessService,
    private readonly transactions: MongoTransactionService,
    private readonly logger: AppLoggerService,
  ) {}

  async checkout(
    actor: AuthActor,
    restaurantId: Types.ObjectId,
    orderId: Types.ObjectId,
    dto: CheckoutDto,
  ): Promise<CheckoutResponse> {
    const key = dto.idempotency_key.toLowerCase();
    const fingerprint = checkoutFingerprint(actor.userId, restaurantId, orderId, dto);
    const replay = async (session?: ClientSession) => {
      // A committed key never bypasses current tenant access, including archived Owner history.
      const { context: access, restaurant } = await this.access.resolveWithRestaurant(
        actor,
        restaurantId,
        ['payments:read'],
        session,
      );
      const payment = await this.payments.findByKeyInRestaurant(restaurantId, key, session);
      return {
        restaurant,
        role: access.role,
        response: payment
          ? await this.fromExisting(payment, restaurantId, orderId, fingerprint, session)
          : null,
      };
    };

    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        const now = new Date();
        const paymentId = new Types.ObjectId();
        const number = paymentNumber(now);
        return await this.transactions.run(async (session) => {
          // The driver may retry this callback after another request has completed the Order.
          const { role, restaurant, response: existing } = await replay(session);
          if (existing) return existing;
          const order = await this.orders.findByIdInRestaurant(orderId, restaurantId, session);
          if (!order) throw missing();
          const policy = canCheckoutOrder({
            role,
            order: {
              status: order.status,
              paymentStatus: order.payment_status,
              source: order.source,
              totalAmount: order.total_amount,
              items: order.items,
            },
          });
          if (!policy.allowed) throw conflict(policy.reason);
          if (order.__v !== dto.expected_version) throw conflict('STALE_VERSION', order.__v);
          this.validateTotals(order, dto.expected_total);
          if (dto.method === 'cash' && dto.cash_tendered < order.total_amount)
            throw new ApiException(400, ERROR_CODES.VALIDATION, 'Cash received is insufficient.', {
              reason: 'INSUFFICIENT_CASH',
            });

          if (
            restaurant.deleted_at !== null ||
            !(await this.restaurants.touchActive(restaurantId, session))
          )
            throw conflict('RESTAURANT_ARCHIVED');
          const user = await this.users.findById(new Types.ObjectId(actor.userId), session);
          if (!user) throw missing();
          if (order.order_type === 'dine_in' && (!order.table_id || !order.table_snapshot))
            throw conflict('TABLE_ORDER_MISMATCH');

          const payment = await this.payments.create(
            buildCheckoutPayment({
              id: paymentId,
              number,
              now,
              order,
              restaurant,
              cashier: user,
              dto,
              fingerprint,
            }),
            session,
          );
          const completed = await this.orders.completeIfVersionMatches(
            order,
            paymentId,
            now,
            session,
          );
          if (!completed) throw conflict('STALE_VERSION');
          let table: TableResponse | null = null;
          if (order.order_type === 'dine_in') {
            if (
              !order.table_id ||
              !(await this.tables.releaseForOrder(order.table_id, restaurantId, orderId, session))
            )
              throw conflict('TABLE_ORDER_MISMATCH');
            const released = await this.tables.findInRestaurant(
              order.table_id,
              restaurantId,
              session,
            );
            if (!released || released.status !== 'available' || released.active_order_id !== null)
              throw conflict('TABLE_ORDER_MISMATCH');
            table = toTableResponse(released);
          }
          return {
            payment: toPaymentResponse(payment),
            order: toOrderResponse(completed),
            table,
            idempotent: false,
          };
        });
      } catch (error: unknown) {
        // Reconcile outside the aborted transaction before reporting any paid/CAS/pointer/key race.
        try {
          const { response: existing } = await replay();
          if (existing) return existing;
          if (duplicateField(error, 'idempotency_key') || duplicateField(error, 'order_id')) {
            const settled = await this.payments.findCompletedByOrder(restaurantId, orderId);
            if (settled) throw conflict('ORDER_CLOSED');
          }
        } catch (recoveryError: unknown) {
          if (recoveryError instanceof ApiException && recoveryError.getStatus() < 500)
            throw recoveryError;
          throw unavailable('RESULT_UNKNOWN');
        }
        if (duplicateField(error, 'payment_number') && attempt < 2) continue;
        if (error instanceof ApiException) {
          if (error.details?.reason === 'TABLE_ORDER_MISMATCH')
            this.logger.error('Order table pointer mismatch; checkout rolled back.', {
              restaurantId: restaurantId.toHexString(),
              orderId: orderId.toHexString(),
              userId: actor.userId,
              reason: 'TABLE_ORDER_MISMATCH',
            });
          throw error;
        }
        throw unavailable(unknownCommit(error) ? 'RESULT_UNKNOWN' : 'DEPENDENCY_UNAVAILABLE');
      }
    }
    throw unavailable('DEPENDENCY_UNAVAILABLE');
  }

  private async fromExisting(
    payment: PaymentRecord,
    restaurantId: Types.ObjectId,
    orderId: Types.ObjectId,
    fingerprint: string,
    session?: ClientSession,
  ): Promise<CheckoutResponse> {
    if (!payment.order_id.equals(orderId) || payment.request_fingerprint !== fingerprint)
      throw conflict('IDEMPOTENCY_KEY_REUSED');
    const order = await this.orders.findByIdInRestaurant(orderId, restaurantId, session);
    if (
      !order ||
      order.status !== 'completed' ||
      order.payment_status !== 'paid' ||
      !order.payment_id?.equals(payment._id)
    )
      throw conflict('PAYMENT_ORDER_MISMATCH');
    return {
      payment: toPaymentResponse(payment),
      order: toOrderResponse(order),
      table: null,
      idempotent: true,
    };
  }

  private validateTotals(order: OrderRecord, expectedTotal: number): void {
    const result = calculateOrderTotals({
      items: order.items.map((item) => ({
        unitPrice: item.unit_price,
        quantity: item.quantity,
        status: item.status,
      })),
      discount: { type: order.discount_type, value: order.discount_value },
      taxRate: order.tax_rate,
      serviceChargeRate: order.service_charge_rate,
    });
    if (
      !result.allowed ||
      order.items.some((item) => item.total_price !== item.unit_price * item.quantity) ||
      result.totals.subtotal !== order.subtotal ||
      result.totals.discountAmount !== order.discount_amount ||
      result.totals.taxAmount !== order.tax_amount ||
      result.totals.serviceChargeAmount !== order.service_charge_amount ||
      result.totals.totalAmount !== order.total_amount
    )
      throw conflict('ORDER_TOTAL_MISMATCH');
    if (expectedTotal !== result.totals.totalAmount) throw conflict('TOTAL_CHANGED');
  }
}
