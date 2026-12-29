import { Injectable } from '@nestjs/common';
import { Types } from 'mongoose';
import type { ClientSession } from 'mongoose';
import { APP_CURRENCY } from 'src/config/business.constants';
import { ERROR_CODES } from 'src/infrastructure/http/constants/error-codes';
import { ApiException } from 'src/infrastructure/http/exceptions/api.exception';
import { REQUEST_TIMEOUT_MS } from 'src/infrastructure/http/interceptors/request-timeout.interceptor';
import { MongoTransactionService } from 'src/infrastructure/mongo/mongo-transaction.service';
import type { AuthActor } from 'src/modules/auth/types/auth.types';
import { MenuItemRepository } from 'src/modules/menu/persistence/menu-item.repository';
import { RestaurantAccessService } from 'src/modules/restaurants/access/restaurant-access.service';
import { evaluateReceiving } from 'src/modules/restaurants/domain/receiving-policy';
import { RestaurantRepository } from 'src/modules/restaurants/persistence/restaurant.repository';
import type { RestaurantRecord } from 'src/modules/restaurants/persistence/restaurant.schema';
import { TableRepository } from 'src/modules/tables/persistence/table.repository';
import type { TableRecord } from 'src/modules/tables/persistence/table.schema';
import { fingerprintPosOrder, fingerprintQrOrder, hashQrToken } from '../domain/order-fingerprint';
import type { OrderFingerprintItem } from '../domain/order-fingerprint';
import { calculateOrderTotals } from '../domain/order-totals';
import type { OrderTotals } from '../domain/order-totals';
import { matchesOrderQuote } from '../domain/order-quote';
import type { CreatePosOrderDto } from '../dto/create-pos-order.dto';
import type { CreateQrOrderDto } from '../dto/create-qr-order.dto';
import { toOrderResponse, toPublicOrderAcknowledgment } from '../mappers/order-response.mapper';
import type {
  OrderResponse,
  PublicOrderAcknowledgmentResponse,
} from '../mappers/order-response.mapper';
import { orderNumber } from '../order-number';
import { OrderRepository } from '../persistence/order.repository';
import type { OrderInsert } from '../persistence/order.repository';
import type { OrderItem } from '../persistence/order-item.schema';
import type { OrderRecord } from '../persistence/order.schema';

export interface PosCreateResponse {
  order: OrderResponse;
  idempotent: boolean;
}

export interface QrCreateResponse {
  acknowledgment: PublicOrderAcknowledgmentResponse;
  idempotent: boolean;
}

function conflict(reason: string): ApiException {
  return new ApiException(409, ERROR_CODES.CONFLICT, 'Order creation conditions changed.', {
    reason,
  });
}

function missing(): ApiException {
  return new ApiException(404, ERROR_CODES.NOT_FOUND, 'Order scope not found.');
}

function invalidQr(): ApiException {
  return new ApiException(404, ERROR_CODES.NOT_FOUND, 'Table QR not found.', {
    reason: 'QR_INVALID',
  });
}

function unavailable(): ApiException {
  return new ApiException(503, ERROR_CODES.INTERNAL, 'Order creation is unavailable.', {
    reason: 'DEPENDENCY_UNAVAILABLE',
  });
}

function numberCollision(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    error.code === 11000 &&
    'keyPattern' in error &&
    typeof error.keyPattern === 'object' &&
    error.keyPattern !== null &&
    'order_number' in error.keyPattern &&
    error.keyPattern.order_number === 1
  );
}

@Injectable()
export class OrderCreationService {
  private readonly qrWrites = new Map<string, Promise<void>>();

  constructor(
    private readonly orders: OrderRepository,
    private readonly restaurants: RestaurantRepository,
    private readonly menu: MenuItemRepository,
    private readonly tables: TableRepository,
    private readonly access: RestaurantAccessService,
    private readonly transactions: MongoTransactionService,
  ) {}

  async createPos(
    actor: AuthActor,
    restaurantId: Types.ObjectId,
    dto: CreatePosOrderDto,
    quote?: string,
  ): Promise<PosCreateResponse> {
    const fingerprint = fingerprintPosOrder({
      actorId: actor.userId,
      restaurantId: restaurantId.toHexString(),
      orderType: dto.order_type,
      tableId: dto.table_id,
      items: dto.items,
      notes: dto.notes,
      customerName: dto.customer_name,
      customerPhone: dto.customer_phone,
    });
    const requestId = dto.request_id.toLowerCase();
    const replay = async (session?: ClientSession) => {
      // Current authorization is required even when a committed Order is already terminal.
      const { restaurant } = await this.access.resolveWithRestaurant(
        actor,
        restaurantId,
        ['orders:read'],
        session,
      );
      const order = await this.orders.findByRequestInRestaurant(restaurantId, requestId, session);
      if (!order) return { restaurant, response: null };
      if (order.source !== 'pos' || order.request_fingerprint !== fingerprint)
        throw conflict('IDEMPOTENCY_KEY_REUSED');
      return { restaurant, response: { order: toOrderResponse(order), idempotent: true } };
    };
    return this.creationRetry(
      async () => {
        const now = new Date();
        const id = new Types.ObjectId();
        const number = orderNumber(now);
        return this.transactions.run(async (session) => {
          // Driver retries can see a winning request; replay must precede all current-state gates.
          const { restaurant, response: existing } = await replay(session);
          if (existing) return existing;
          if (restaurant.deleted_at !== null) throw conflict('RESTAURANT_ARCHIVED');
          if (!(await this.restaurants.touchActive(restaurantId, session)))
            throw conflict('RESTAURANT_ARCHIVED');
          let table: TableRecord | null = null;
          if (dto.order_type === 'dine_in') {
            if (!dto.table_id) throw missing();
            table = await this.tables.findInRestaurant(
              new Types.ObjectId(dto.table_id),
              restaurantId,
              session,
            );
            if (!table) throw missing();
          }
          this.receiving(restaurant, table, 'pos');
          const items = await this.snapshots(dto.items, restaurantId, now, session);
          if (!matchesOrderQuote(quote, restaurant, items)) throw conflict('QUOTE_CHANGED');
          const totals = this.totals(items, restaurant);
          if (
            table &&
            !(await this.tables.claimAvailableTable(table._id, restaurantId, id, session))
          )
            throw conflict('TABLE_BUSY');
          const order = await this.orders.create(
            {
              ...this.baseOrder(id, number, restaurant, items, totals, now),
              request_id: requestId,
              request_fingerprint: fingerprint,
              order_type: dto.order_type,
              source: 'pos',
              table_id: table?._id ?? null,
              table_snapshot: table ? { table_number: table.table_number, name: table.name } : null,
              status: 'confirmed',
              customer_name: dto.customer_name ?? null,
              customer_phone: dto.customer_phone ?? null,
              notes: dto.notes ?? null,
              created_by_user_id: new Types.ObjectId(actor.userId),
              confirmed_by_user_id: new Types.ObjectId(actor.userId),
              confirmed_at: now,
            },
            session,
          );
          return { order: toOrderResponse(order), idempotent: false };
        });
      },
      async () => (await replay()).response,
    );
  }

  async createQr(dto: CreateQrOrderDto, quote?: string): Promise<QrCreateResponse> {
    const qrCode = dto.qr_code.toLowerCase();
    const requestId = dto.request_id.toLowerCase();
    const tokenHash = hashQrToken(qrCode);
    const fingerprint = fingerprintQrOrder({ qrCode, items: dto.items, notes: dto.notes });
    const fromExisting = (order: OrderRecord): QrCreateResponse => {
      if (
        order.source !== 'qr' ||
        order.qr_token_hash !== tokenHash ||
        order.request_fingerprint !== fingerprint
      )
        throw conflict('IDEMPOTENCY_KEY_REUSED');
      return { acknowledgment: toPublicOrderAcknowledgment(order), idempotent: true };
    };
    const deadline = Date.now() + REQUEST_TIMEOUT_MS / 2;
    return this.creationRetry(
      async () => {
        // Only a scheduling hint. Recheck the QR binding and all business rules in the transaction.
        const restaurantId = await this.tables.restaurantForQr(qrCode);
        if (!restaurantId) throw invalidQr();
        return this.inQrTurn(restaurantId.toHexString(), async () => {
          if (Date.now() >= deadline) throw unavailable();
          const now = new Date();
          const id = new Types.ObjectId();
          const number = orderNumber(now);
          return this.transactions.run(async (session) => {
            const existing = await this.orders.findByRequestInRestaurant(
              restaurantId,
              requestId,
              session,
            );
            if (existing) return fromExisting(existing);
            const table = await this.tables.findByQr(qrCode, session);
            if (!table || !table.restaurant_id.equals(restaurantId)) throw invalidQr();
            const restaurant = await this.restaurants.findById(table.restaurant_id, session);
            if (!restaurant || restaurant.deleted_at !== null || !restaurant.is_published)
              throw missing();
            if (!(await this.restaurants.touchActive(restaurant._id, session))) throw missing();
            this.receiving(restaurant, table, 'qr');
            const items = await this.snapshots(dto.items, restaurant._id, now, session);
            if (!matchesOrderQuote(quote, restaurant, items)) throw conflict('QUOTE_CHANGED');
            const totals = this.totals(items, restaurant);
            if (!(await this.tables.claimAvailableTable(table._id, restaurant._id, id, session)))
              throw conflict('TABLE_BUSY');
            const tableSnapshot = { table_number: table.table_number, name: table.name };
            const order = await this.orders.create(
              {
                ...this.baseOrder(id, number, restaurant, items, totals, now),
                request_id: requestId,
                request_fingerprint: fingerprint,
                order_type: 'dine_in',
                source: 'qr',
                table_id: table._id,
                table_snapshot: tableSnapshot,
                status: 'pending',
                customer_name: null,
                customer_phone: null,
                notes: dto.notes ?? null,
                created_by_user_id: null,
                confirmed_by_user_id: null,
                confirmed_at: null,
                qr_token_hash: tokenHash,
                creation_ack_snapshot: {
                  id,
                  order_number: number,
                  table: tableSnapshot,
                  status: 'pending',
                  total_amount: totals.totalAmount,
                  currency: APP_CURRENCY,
                  created_at: now,
                },
              },
              session,
            );
            return { acknowledgment: toPublicOrderAcknowledgment(order), idempotent: false };
          });
        });
      },
      async () => {
        // Old QR codes can still replay their immutable acknowledgment after rotation.
        const order = await this.orders.findQrReplay(requestId, tokenHash);
        return order ? fromExisting(order) : null;
      },
    );
  }

  // Simultaneous QR transactions all write the same restaurant version. Wait before starting
  // a snapshot, never while holding a session. MongoDB still arbitrates across processes.
  private async inQrTurn(key: string, create: () => Promise<QrCreateResponse>) {
    const previous = this.qrWrites.get(key) ?? Promise.resolve();
    const result = previous.then(create);
    const done = result.then(
      () => undefined,
      () => undefined,
    );
    this.qrWrites.set(key, done);
    try {
      return await result;
    } finally {
      if (this.qrWrites.get(key) === done) this.qrWrites.delete(key);
    }
  }

  private receiving(
    restaurant: RestaurantRecord,
    table: TableRecord | null,
    channel: 'pos' | 'qr',
  ): void {
    const ordering = evaluateReceiving({
      channel,
      isPublished: restaurant.is_published,
      acceptsOrders: restaurant.accepts_orders,
      platformStatus: restaurant.platform_status,
      // The requested catalog is checked next; a valid non-empty request proves a saleable catalog.
      hasSaleableItems: true,
      ...(table
        ? {
            table: {
              isActive: table.is_active,
              isAvailable: table.status === 'available' && table.active_order_id === null,
            },
          }
        : {}),
    });
    if (ordering.reason === 'suspended')
      throw new ApiException(403, ERROR_CODES.FORBIDDEN, 'Restaurant is suspended.', {
        reason: 'RESTAURANT_SUSPENDED',
      });
    if (ordering.reason === 'owner_closed')
      throw new ApiException(
        403,
        ERROR_CODES.FORBIDDEN,
        'Restaurant is not accepting new orders.',
        {
          reason: 'OWNER_CLOSED',
        },
      );
    if (!ordering.can_order)
      throw conflict(ordering.reason?.toUpperCase() ?? 'RECEIVING_UNAVAILABLE');
  }

  private async snapshots(
    requested: readonly OrderFingerprintItem[],
    restaurantId: Types.ObjectId,
    now: Date,
    session: ClientSession,
  ): Promise<OrderItem[]> {
    const ids = requested.map((item) => new Types.ObjectId(item.menu_item_id));
    const saleable = await this.menu.findOrderItemsInRestaurant(restaurantId, ids, session);
    if (!saleable) throw missing();
    const byId = new Map(saleable.map((item) => [item._id.toHexString(), item]));
    return requested.map((requestedItem) => {
      const item = byId.get(requestedItem.menu_item_id.toLowerCase());
      if (!item) throw conflict('ITEM_UNAVAILABLE');
      return {
        _id: new Types.ObjectId(),
        menu_item_id: item._id,
        item_name: item.name,
        unit_price: item.base_price,
        quantity: requestedItem.quantity,
        total_price: item.base_price * requestedItem.quantity,
        notes: requestedItem.notes ?? null,
        status: 'pending',
        cancelled_by_user_id: null,
        cancelled_at: null,
        cancel_reason: null,
        updated_at: now,
      };
    });
  }

  private totals(items: readonly OrderItem[], restaurant: RestaurantRecord): OrderTotals {
    const result = calculateOrderTotals({
      items: items.map((item) => ({
        unitPrice: item.unit_price,
        quantity: item.quantity,
        status: item.status,
      })),
      discount: { type: 'none', value: 0 },
      taxRate: restaurant.tax_rate,
      serviceChargeRate: restaurant.service_charge_rate,
    });
    if (!result.allowed)
      throw new ApiException(
        result.kind === 'validation' ? 400 : 409,
        result.kind === 'validation' ? ERROR_CODES.VALIDATION : ERROR_CODES.CONFLICT,
        'Order totals are invalid.',
        { reason: result.reason },
      );
    return result.totals;
  }

  private baseOrder(
    id: Types.ObjectId,
    number: string,
    restaurant: RestaurantRecord,
    items: OrderItem[],
    totals: OrderTotals,
    now: Date,
  ) {
    return {
      _id: id,
      restaurant_id: restaurant._id,
      order_number: number,
      payment_status: 'unpaid' as const,
      payment_id: null,
      items,
      subtotal: totals.subtotal,
      discount_type: 'none' as const,
      discount_value: 0,
      discount_amount: totals.discountAmount,
      tax_rate: restaurant.tax_rate,
      service_charge_rate: restaurant.service_charge_rate,
      tax_amount: totals.taxAmount,
      service_charge_amount: totals.serviceChargeAmount,
      total_amount: totals.totalAmount,
      cancelled_by_user_id: null,
      cancelled_at: null,
      cancel_reason: null,
      discount_by_user_id: null,
      discount_reason: null,
      completed_at: null,
      created_at: now,
      updated_at: now,
    } satisfies Partial<OrderInsert>;
  }

  private async creationRetry<T>(
    create: () => Promise<T>,
    replay: () => Promise<T | null>,
  ): Promise<T> {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        return await create();
      } catch (error: unknown) {
        // Reconcile after abort, including TABLE_BUSY and callback retries, not only duplicate keys.
        let committed: T | null;
        try {
          committed = await replay();
        } catch (replayError: unknown) {
          if (replayError instanceof ApiException) throw replayError;
          throw unavailable();
        }
        if (committed) return committed;
        if (numberCollision(error) && attempt < 2) continue;
        if (error instanceof ApiException) throw error;
        throw unavailable();
      }
    }
    throw unavailable();
  }
}
