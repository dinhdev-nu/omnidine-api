import { Injectable } from '@nestjs/common';
import type { OnModuleInit } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import type { ClientSession, FilterQuery } from 'mongoose';
import { BUSINESS_TIMEZONE } from 'src/config/business.constants';
import type { ReportPeriod } from 'src/modules/reports/domain/report-period';
import { ORDER_STATUS } from '../order.constants';
import type { OrderStatus, OrderType } from '../order.constants';
import { Order } from './order.schema';
import type { OrderRecord } from './order.schema';

export type OrderInsert = Omit<OrderRecord, '__v'>;

export type OrderMutationChanges = Partial<
  Pick<
    OrderRecord,
    | 'items'
    | 'status'
    | 'confirmed_by_user_id'
    | 'confirmed_at'
    | 'cancelled_by_user_id'
    | 'cancelled_at'
    | 'cancel_reason'
    | 'discount_type'
    | 'discount_value'
    | 'discount_by_user_id'
    | 'discount_reason'
    | 'subtotal'
    | 'discount_amount'
    | 'tax_amount'
    | 'service_charge_amount'
    | 'total_amount'
  >
>;

export interface OrderListQuery {
  page: number;
  limit: number;
  status?: OrderStatus;
  orderType?: OrderType;
  tableId?: Types.ObjectId;
  created?: ReportPeriod;
  cancelled?: ReportPeriod;
  requestId?: string;
}

@Injectable()
export class OrderRepository implements OnModuleInit {
  constructor(@InjectModel(Order.name) private readonly orders: Model<Order>) {}

  async onModuleInit(): Promise<void> {
    await this.orders.init();
  }

  async hasOpenOrders(restaurantId: Types.ObjectId, session: ClientSession): Promise<boolean> {
    const order = await this.orders
      .exists({
        restaurant_id: restaurantId,
        status: { $in: [ORDER_STATUS.PENDING, ORDER_STATUS.CONFIRMED] },
      })
      .session(session)
      .exec();
    return order !== null;
  }

  async aggregateCancelledInPeriod(
    restaurantId: Types.ObjectId,
    start: Date,
    end: Date,
    session: ClientSession,
  ): Promise<{ _id: string; count: number }[]> {
    return this.orders
      .aggregate<{ _id: string; count: number }>([
        {
          $match: {
            restaurant_id: restaurantId,
            status: ORDER_STATUS.CANCELLED,
            cancelled_at: { $gte: start, $lt: end },
          },
        },
        {
          $group: {
            _id: {
              $dateToString: {
                date: '$cancelled_at',
                format: '%Y-%m-%d',
                timezone: BUSINESS_TIMEZONE,
              },
            },
            count: { $sum: 1 },
          },
        },
      ])
      .session(session)
      .exec();
  }

  async findByIdInRestaurant(
    id: Types.ObjectId,
    restaurantId: Types.ObjectId,
    session?: ClientSession,
  ): Promise<OrderRecord | null> {
    return this.orders
      .findOne({ _id: id, restaurant_id: restaurantId })
      .session(session ?? null)
      .lean<OrderRecord>()
      .exec();
  }

  async findByRequestInRestaurant(
    restaurantId: Types.ObjectId,
    requestId: string,
    session?: ClientSession,
  ): Promise<OrderRecord | null> {
    return this.orders
      .findOne({ restaurant_id: restaurantId, request_id: requestId })
      .session(session ?? null)
      .lean<OrderRecord>()
      .exec();
  }

  async findQrReplay(requestId: string, qrTokenHash: string): Promise<OrderRecord | null> {
    return this.orders
      .findOne({ request_id: requestId, qr_token_hash: qrTokenHash, source: 'qr' })
      .lean<OrderRecord>()
      .exec();
  }

  async create(input: OrderInsert, session: ClientSession): Promise<OrderRecord> {
    const [order] = await this.orders.create([input], { session, timestamps: false });
    if (!order) throw new Error('Created order is unavailable.');
    return order.toObject<OrderRecord>();
  }

  async updateIfVersionMatches(
    current: OrderRecord,
    changes: OrderMutationChanges,
    session: ClientSession,
  ): Promise<OrderRecord | null> {
    return this.orders
      .findOneAndUpdate(
        {
          _id: current._id,
          restaurant_id: current.restaurant_id,
          __v: current.__v,
          status: current.status,
          payment_status: current.payment_status,
        },
        { $set: { ...changes, updated_at: new Date() }, $inc: { __v: 1 } },
        // Services set the changed item's timestamp; keep timestamps on untouched snapshots.
        { new: true, session, runValidators: true, timestamps: false },
      )
      .lean<OrderRecord>()
      .exec();
  }

  async listInRestaurant(
    restaurantId: Types.ObjectId,
    query: OrderListQuery,
  ): Promise<{ records: OrderRecord[]; total: number }> {
    const filter: FilterQuery<Order> = { restaurant_id: restaurantId };
    if (query.status !== undefined) filter.status = query.status;
    if (query.orderType !== undefined) filter.order_type = query.orderType;
    if (query.tableId !== undefined) filter.table_id = query.tableId;
    if (query.requestId !== undefined) filter.request_id = query.requestId;
    if (query.created) filter.created_at = { $gte: query.created.start, $lt: query.created.end };
    if (query.cancelled)
      filter.cancelled_at = { $gte: query.cancelled.start, $lt: query.cancelled.end };
    const total = await this.orders.countDocuments(filter).exec();
    const skip = (query.page - 1) * query.limit;
    if (!Number.isSafeInteger(skip) || skip >= total) return { records: [], total };
    const records = await this.orders
      .find(filter)
      .sort({ created_at: -1, _id: -1 })
      .skip(skip)
      .limit(query.limit)
      .lean<OrderRecord[]>()
      .exec();
    return { records, total };
  }

  async completeIfVersionMatches(
    current: OrderRecord,
    paymentId: Types.ObjectId,
    completedAt: Date,
    session: ClientSession,
  ): Promise<OrderRecord | null> {
    return this.orders
      .findOneAndUpdate(
        {
          _id: current._id,
          restaurant_id: current.restaurant_id,
          __v: current.__v,
          status: ORDER_STATUS.CONFIRMED,
          payment_status: 'unpaid',
          payment_id: null,
        },
        {
          $set: {
            status: ORDER_STATUS.COMPLETED,
            payment_status: 'paid',
            payment_id: paymentId,
            completed_at: completedAt,
            updated_at: completedAt,
          },
          $inc: { __v: 1 },
        },
        { new: true, session, runValidators: true, timestamps: false },
      )
      .lean<OrderRecord>()
      .exec();
  }

  async findOpenByIdInTable(
    orderId: Types.ObjectId,
    restaurantId: Types.ObjectId,
    tableId: Types.ObjectId,
    session?: ClientSession,
  ): Promise<OrderRecord | null> {
    return this.orders
      .findOne({
        _id: orderId,
        restaurant_id: restaurantId,
        table_id: tableId,
        order_type: 'dine_in',
        status: { $in: [ORDER_STATUS.PENDING, ORDER_STATUS.CONFIRMED] },
        payment_status: 'unpaid',
      })
      .session(session ?? null)
      .lean<OrderRecord>()
      .exec();
  }
}
