import { Injectable } from '@nestjs/common';
import { Types } from 'mongoose';
import type { ClientSession } from 'mongoose';
import { ERROR_CODES } from 'src/infrastructure/http/constants/error-codes';
import { ApiException } from 'src/infrastructure/http/exceptions/api.exception';
import { AppLoggerService } from 'src/infrastructure/logging/logger.service';
import { MongoTransactionService } from 'src/infrastructure/mongo/mongo-transaction.service';
import type { AuthActor } from 'src/modules/auth/types/auth.types';
import { MenuItemRepository } from 'src/modules/menu/persistence/menu-item.repository';
import { RestaurantAccessService } from 'src/modules/restaurants/access/restaurant-access.service';
import { RestaurantRepository } from 'src/modules/restaurants/persistence/restaurant.repository';
import { TableRepository } from 'src/modules/tables/persistence/table.repository';
import {
  canAddOrderItems,
  canCancelOrder,
  canCancelOrderItem,
  canConfirmOrder,
  canEditOrderItem,
  canProgressOrderItem,
  canSetOrderDiscount,
} from '../domain/order-policy';
import type { OrderPolicyContext, OrderPolicyResult } from '../domain/order-policy';
import { calculateOrderTotals } from '../domain/order-totals';
import type { AddOrderItemsDto } from '../dto/add-order-items.dto';
import type { CancelOrderDto } from '../dto/cancel-order.dto';
import type { ConfirmOrderDto } from '../dto/confirm-order.dto';
import type { ProgressOrderItemDto } from '../dto/progress-order-item.dto';
import type { SetOrderDiscountDto } from '../dto/set-order-discount.dto';
import type { UpdateOrderItemDto } from '../dto/update-order-item.dto';
import { toOrderResponse } from '../mappers/order-response.mapper';
import type { OrderResponse } from '../mappers/order-response.mapper';
import { MAX_ORDER_ITEMS, ORDER_ITEM_STATUS, ORDER_STATUS, ORDER_TYPE } from '../order.constants';
import type { OrderItem } from '../persistence/order-item.schema';
import { OrderRepository } from '../persistence/order.repository';
import type { OrderMutationChanges } from '../persistence/order.repository';
import type { OrderRecord } from '../persistence/order.schema';

interface MutationContext {
  order: OrderRecord;
  policy: OrderPolicyContext;
  session: ClientSession;
}

function conflict(reason: string, currentVersion?: number): ApiException {
  return new ApiException(409, ERROR_CODES.CONFLICT, 'Order state has changed.', {
    reason,
    ...(currentVersion === undefined ? {} : { current_version: currentVersion }),
  });
}

function missing(): ApiException {
  return new ApiException(404, ERROR_CODES.NOT_FOUND, 'Order resource not found.');
}

function requirePolicy(result: OrderPolicyResult): void {
  if (result.allowed) return;
  if (result.reason === 'FORBIDDEN')
    throw new ApiException(403, ERROR_CODES.FORBIDDEN, 'This action requires the owner.');
  if (result.reason === 'PLATFORM_SUSPENDED')
    throw new ApiException(403, ERROR_CODES.FORBIDDEN, 'Restaurant is suspended.', {
      reason: 'RESTAURANT_SUSPENDED',
    });
  if (result.reason === 'ITEM_NOT_FOUND') throw missing();
  if (result.reason === 'INVALID_QUANTITY')
    throw new ApiException(400, ERROR_CODES.VALIDATION, 'Invalid item quantity.', {
      reason: 'INVALID_PAYLOAD',
    });
  throw conflict(
    result.reason === 'ORDER_STATUS_INVALID' || result.reason === 'ITEM_STATUS_INVALID'
      ? 'INVALID_TRANSITION'
      : result.reason,
  );
}

function totalsChanges(
  order: OrderRecord,
  items: readonly OrderItem[],
  discount = { type: order.discount_type, value: order.discount_value },
): OrderMutationChanges {
  const result = calculateOrderTotals({
    items: items.map((item) => ({
      unitPrice: item.unit_price,
      quantity: item.quantity,
      status: item.status,
    })),
    discount,
    taxRate: order.tax_rate,
    serviceChargeRate: order.service_charge_rate,
  });
  if (!result.allowed) {
    if (result.kind === 'conflict') throw conflict(result.reason);
    throw new ApiException(400, ERROR_CODES.VALIDATION, 'Invalid order amounts.', {
      reason: result.reason,
    });
  }
  return {
    subtotal: result.totals.subtotal,
    discount_amount: result.totals.discountAmount,
    tax_amount: result.totals.taxAmount,
    service_charge_amount: result.totals.serviceChargeAmount,
    total_amount: result.totals.totalAmount,
  };
}

@Injectable()
export class OrderMutationService {
  constructor(
    private readonly orders: OrderRepository,
    private readonly menu: MenuItemRepository,
    private readonly restaurants: RestaurantRepository,
    private readonly tables: TableRepository,
    private readonly access: RestaurantAccessService,
    private readonly transactions: MongoTransactionService,
    private readonly logger: AppLoggerService,
  ) {}

  async confirm(
    actor: AuthActor,
    restaurantId: Types.ObjectId,
    orderId: Types.ObjectId,
    dto: ConfirmOrderDto,
  ): Promise<OrderResponse> {
    return this.mutate(actor, restaurantId, orderId, dto.expected_version, ({ policy }) => {
      requirePolicy(canConfirmOrder(policy));
      return {
        status: ORDER_STATUS.CONFIRMED,
        confirmed_by_user_id: new Types.ObjectId(actor.userId),
        confirmed_at: new Date(),
      };
    });
  }

  async addItems(
    actor: AuthActor,
    restaurantId: Types.ObjectId,
    orderId: Types.ObjectId,
    dto: AddOrderItemsDto,
  ): Promise<OrderResponse> {
    return this.mutate(actor, restaurantId, orderId, dto.expected_version, async (context) => {
      requirePolicy(
        canAddOrderItems(context.policy, { platformStatus: 'active', isSaleable: true }),
      );
      if (context.order.items.length + dto.items.length > MAX_ORDER_ITEMS)
        throw conflict('ITEM_LIMIT_EXCEEDED');
      const restaurant = await this.restaurants.findById(restaurantId, context.session);
      if (!restaurant) throw missing();
      requirePolicy(
        canAddOrderItems(context.policy, {
          platformStatus: restaurant.platform_status,
          isSaleable: true,
        }),
      );
      const ids = dto.items.map((item) => new Types.ObjectId(item.menu_item_id));
      const scoped = await this.menu.findByIdsInRestaurant(restaurantId, ids, context.session);
      const scopedIds = new Set(scoped.map((item) => item._id.toHexString()));
      if (ids.some((id) => !scopedIds.has(id.toHexString()))) throw missing();
      const saleable = await this.menu.findSaleableByIds(restaurantId, ids, context.session);
      const byId = new Map(saleable.map((item) => [item._id.toHexString(), item]));
      const now = new Date();
      const additions: OrderItem[] = dto.items.map((line) => {
        const item = byId.get(new Types.ObjectId(line.menu_item_id).toHexString());
        if (!item) throw conflict('ITEM_UNAVAILABLE');
        return {
          _id: new Types.ObjectId(),
          menu_item_id: item._id,
          item_name: item.name,
          unit_price: item.base_price,
          quantity: line.quantity,
          total_price: item.base_price * line.quantity,
          notes: line.notes ?? null,
          status: ORDER_ITEM_STATUS.PENDING,
          cancelled_by_user_id: null,
          cancelled_at: null,
          cancel_reason: null,
          updated_at: now,
        };
      });
      const items = [...context.order.items, ...additions];
      return { items, ...totalsChanges(context.order, items) };
    });
  }

  async updateItem(
    actor: AuthActor,
    restaurantId: Types.ObjectId,
    orderId: Types.ObjectId,
    itemId: Types.ObjectId,
    dto: UpdateOrderItemDto,
  ): Promise<OrderResponse> {
    if (dto.quantity === undefined && dto.notes === undefined)
      throw new ApiException(400, ERROR_CODES.VALIDATION, 'At least one item field is required.', {
        reason: 'INVALID_PAYLOAD',
      });
    return this.mutate(actor, restaurantId, orderId, dto.expected_version, async (context) => {
      const index = context.order.items.findIndex((item) => item._id.equals(itemId));
      const change = { quantity: dto.quantity };
      requirePolicy(
        canEditOrderItem(context.policy, index, change, {
          platformStatus: 'active',
          isSaleable: true,
        }),
      );
      const current = context.order.items[index];
      if (!current) throw missing();
      if (dto.quantity !== undefined && dto.quantity > current.quantity) {
        const restaurant = await this.restaurants.findById(restaurantId, context.session);
        if (!restaurant) throw missing();
        const saleable = await this.menu.findSaleableByIds(
          restaurantId,
          [current.menu_item_id],
          context.session,
        );
        requirePolicy(
          canEditOrderItem(context.policy, index, change, {
            platformStatus: restaurant.platform_status,
            isSaleable: saleable.length === 1,
          }),
        );
      }
      const quantity = dto.quantity ?? current.quantity;
      const notes = dto.notes === undefined ? current.notes : dto.notes;
      const items = context.order.items.map((item, itemIndex) =>
        itemIndex === index
          ? {
              ...item,
              quantity,
              notes,
              total_price: item.unit_price * quantity,
              updated_at: new Date(),
            }
          : item,
      );
      const amounts = totalsChanges(context.order, items);
      if (quantity === current.quantity && notes === current.notes) return null;
      return { items, ...amounts };
    });
  }

  async progressItem(
    actor: AuthActor,
    restaurantId: Types.ObjectId,
    orderId: Types.ObjectId,
    itemId: Types.ObjectId,
    dto: ProgressOrderItemDto,
  ): Promise<OrderResponse> {
    return this.mutate(actor, restaurantId, orderId, dto.expected_version, (context) => {
      const index = context.order.items.findIndex((item) => item._id.equals(itemId));
      requirePolicy(canProgressOrderItem(context.policy, index, dto.status));
      return {
        items: context.order.items.map((item, itemIndex) =>
          itemIndex === index ? { ...item, status: dto.status, updated_at: new Date() } : item,
        ),
      };
    });
  }

  async cancelItem(
    actor: AuthActor,
    restaurantId: Types.ObjectId,
    orderId: Types.ObjectId,
    itemId: Types.ObjectId,
    dto: CancelOrderDto,
  ): Promise<OrderResponse> {
    return this.mutate(actor, restaurantId, orderId, dto.expected_version, (context) => {
      const index = context.order.items.findIndex((item) => item._id.equals(itemId));
      requirePolicy(canCancelOrderItem(context.policy, index));
      const now = new Date();
      const items = context.order.items.map((item, itemIndex) =>
        itemIndex === index
          ? {
              ...item,
              status: ORDER_ITEM_STATUS.CANCELLED,
              cancelled_by_user_id: new Types.ObjectId(actor.userId),
              cancelled_at: now,
              cancel_reason: dto.cancel_reason,
              updated_at: now,
            }
          : item,
      );
      return { items, ...totalsChanges(context.order, items) };
    });
  }

  async cancel(
    actor: AuthActor,
    restaurantId: Types.ObjectId,
    orderId: Types.ObjectId,
    dto: CancelOrderDto,
  ): Promise<OrderResponse> {
    return this.mutate(actor, restaurantId, orderId, dto.expected_version, ({ policy }) => {
      requirePolicy(canCancelOrder(policy));
      return {
        status: ORDER_STATUS.CANCELLED,
        cancelled_by_user_id: new Types.ObjectId(actor.userId),
        cancelled_at: new Date(),
        cancel_reason: dto.cancel_reason,
      };
    });
  }

  async setDiscount(
    actor: AuthActor,
    restaurantId: Types.ObjectId,
    orderId: Types.ObjectId,
    dto: SetOrderDiscountDto,
  ): Promise<OrderResponse> {
    return this.mutate(actor, restaurantId, orderId, dto.expected_version, ({ policy, order }) => {
      requirePolicy(canSetOrderDiscount(policy));
      const amounts = totalsChanges(order, order.items, { type: dto.type, value: dto.value });
      if (
        order.discount_type === dto.type &&
        order.discount_value === dto.value &&
        order.discount_reason === dto.reason
      )
        return null;
      return {
        ...amounts,
        discount_type: dto.type,
        discount_value: dto.value,
        discount_by_user_id: new Types.ObjectId(actor.userId),
        discount_reason: dto.reason,
      };
    });
  }

  private async mutate(
    actor: AuthActor,
    restaurantId: Types.ObjectId,
    orderId: Types.ObjectId,
    expectedVersion: number,
    change: (
      context: MutationContext,
    ) => OrderMutationChanges | null | Promise<OrderMutationChanges | null>,
  ): Promise<OrderResponse> {
    try {
      return await this.transactions.run(async (session) => {
        const access = await this.access.resolve(
          actor,
          restaurantId,
          ['operations:access'],
          session,
        );
        const order = await this.orders.findByIdInRestaurant(orderId, restaurantId, session);
        if (!order) throw missing();
        if (order.__v !== expectedVersion) throw conflict('STALE_VERSION', order.__v);
        const policy: OrderPolicyContext = {
          role: access.role,
          order: {
            status: order.status,
            paymentStatus: order.payment_status,
            source: order.source,
            totalAmount: order.total_amount,
            items: order.items,
          },
        };
        const changes = await change({ order, policy, session });
        if (changes === null) return toOrderResponse(order);
        const saved = await this.orders.updateIfVersionMatches(order, changes, session);
        if (!saved) throw conflict('STALE_VERSION');
        if (changes.status === ORDER_STATUS.CANCELLED && order.order_type === ORDER_TYPE.DINE_IN) {
          if (
            order.table_id === null ||
            !(await this.tables.releaseForOrder(order.table_id, restaurantId, orderId, session))
          )
            throw conflict('TABLE_ORDER_MISMATCH');
        }
        return toOrderResponse(saved);
      });
    } catch (error: unknown) {
      if (error instanceof ApiException) {
        if (error.details?.reason === 'TABLE_ORDER_MISMATCH')
          this.logger.error('Order table pointer mismatch; mutation rolled back.', {
            restaurantId: restaurantId.toHexString(),
            orderId: orderId.toHexString(),
            userId: actor.userId,
            reason: 'TABLE_ORDER_MISMATCH',
          });
        throw error;
      }
      throw new ApiException(503, ERROR_CODES.INTERNAL, 'Order mutation is unavailable.', {
        reason: 'DEPENDENCY_UNAVAILABLE',
      });
    }
  }
}
