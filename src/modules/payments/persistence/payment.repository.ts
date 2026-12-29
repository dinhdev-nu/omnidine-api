import { Injectable } from '@nestjs/common';
import type { OnModuleInit } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import type { ClientSession, FilterQuery, mongo } from 'mongoose';
import { BUSINESS_TIMEZONE } from 'src/config/business.constants';
import { PAYMENT_STATUS } from '../payment.constants';
import type { PaymentMethod } from '../payment.constants';
import { Payment } from './payment.schema';
import type { PaymentRecord } from './payment.schema';

export type PaymentInsert = PaymentRecord;

export interface PaymentListQuery {
  page: number;
  limit: number;
  orderId?: Types.ObjectId;
  method?: PaymentMethod;
  processedFrom?: Date;
  processedBefore?: Date;
}

interface CollectedPaymentTotals {
  date: string;
  totalCollected: number;
  cashCollected: number;
  bankCollected: number;
  paidOrderCount: number;
  discountTotal: number;
}

interface CollectedPaymentAggregate {
  _id: string;
  total: mongo.Long | number;
  cash: mongo.Long | number;
  bank: mongo.Long | number;
  count: mongo.Long | number;
  discount: mongo.Long | number;
}

function aggregateInteger(value: mongo.Long | number): number {
  const result = typeof value === 'number' ? value : Number(value.toString());
  if (!Number.isSafeInteger(result) || result < 0)
    throw new Error('A collected payment aggregate exceeds the supported integer range.');
  return result;
}

@Injectable()
export class PaymentRepository implements OnModuleInit {
  constructor(@InjectModel(Payment.name) private readonly payments: Model<Payment>) {}

  async onModuleInit(): Promise<void> {
    await this.payments.init();
  }

  async findByKeyInRestaurant(
    restaurantId: Types.ObjectId,
    key: string,
    session?: ClientSession,
  ): Promise<PaymentRecord | null> {
    return this.payments
      .findOne({ restaurant_id: restaurantId, idempotency_key: key })
      .session(session ?? null)
      .lean<PaymentRecord>()
      .exec();
  }

  async findCompletedByOrder(
    restaurantId: Types.ObjectId,
    orderId: Types.ObjectId,
    session?: ClientSession,
  ): Promise<PaymentRecord | null> {
    return this.payments
      .findOne({
        restaurant_id: restaurantId,
        order_id: orderId,
        status: PAYMENT_STATUS.COMPLETED,
      })
      .session(session ?? null)
      .lean<PaymentRecord>()
      .exec();
  }

  async findByIdInRestaurant(
    id: Types.ObjectId,
    restaurantId: Types.ObjectId,
    session?: ClientSession,
  ): Promise<PaymentRecord | null> {
    return this.payments
      .findOne({ _id: id, restaurant_id: restaurantId, status: PAYMENT_STATUS.COMPLETED })
      .session(session ?? null)
      .lean<PaymentRecord>()
      .exec();
  }

  async create(input: PaymentInsert, session: ClientSession): Promise<PaymentRecord> {
    const [payment] = await this.payments.create([input], { session, timestamps: false });
    if (!payment) throw new Error('Created payment is unavailable.');
    return payment.toObject<PaymentRecord>();
  }

  async listInRestaurant(
    restaurantId: Types.ObjectId,
    query: PaymentListQuery,
  ): Promise<{ records: PaymentRecord[]; total: number }> {
    const filter: FilterQuery<Payment> = {
      restaurant_id: restaurantId,
      status: PAYMENT_STATUS.COMPLETED,
    };
    if (query.orderId !== undefined) filter.order_id = query.orderId;
    if (query.method !== undefined) filter.method = query.method;
    if (query.processedFrom !== undefined && query.processedBefore !== undefined)
      filter.processed_at = { $gte: query.processedFrom, $lt: query.processedBefore };
    const total = await this.payments.countDocuments(filter).exec();
    const skip = (query.page - 1) * query.limit;
    if (!Number.isSafeInteger(skip) || skip >= total) return { records: [], total };
    const records = await this.payments
      .find(filter)
      .sort({ processed_at: -1, _id: -1 })
      .skip(skip)
      .limit(query.limit)
      .lean<PaymentRecord[]>()
      .exec();
    return { records, total };
  }

  async aggregateCompletedInPeriod(
    restaurantId: Types.ObjectId,
    start: Date,
    end: Date,
    session: ClientSession,
  ): Promise<CollectedPaymentTotals[]> {
    // Sum integer units as int64 so valid safe-integer totals cannot lose a dong to double rounding.
    const results = await this.payments
      .aggregate<CollectedPaymentAggregate>([
        {
          $match: {
            restaurant_id: restaurantId,
            status: PAYMENT_STATUS.COMPLETED,
            processed_at: { $gte: start, $lt: end },
          },
        },
        {
          $lookup: {
            from: 'orders',
            let: { orderId: '$order_id', paymentId: '$_id', restaurantId: '$restaurant_id' },
            pipeline: [
              {
                $match: {
                  $expr: {
                    $and: [
                      { $eq: ['$_id', '$$orderId'] },
                      { $eq: ['$restaurant_id', '$$restaurantId'] },
                      { $eq: ['$payment_id', '$$paymentId'] },
                      { $eq: ['$status', 'completed'] },
                      { $eq: ['$payment_status', 'paid'] },
                    ],
                  },
                },
              },
              { $project: { _id: 0, discount_amount: 1 } },
            ],
            as: 'paid_order',
          },
        },
        {
          $group: {
            _id: {
              $dateToString: {
                date: '$processed_at',
                format: '%Y-%m-%d',
                timezone: BUSINESS_TIMEZONE,
              },
            },
            total: { $sum: { $toLong: '$amount' } },
            cash: {
              $sum: { $toLong: { $cond: [{ $eq: ['$method', 'cash'] }, '$amount', 0] } },
            },
            bank: {
              $sum: {
                $toLong: { $cond: [{ $eq: ['$method', 'banking_transfer'] }, '$amount', 0] },
              },
            },
            count: { $sum: 1 },
            discount: {
              $sum: {
                $toLong: { $ifNull: [{ $arrayElemAt: ['$paid_order.discount_amount', 0] }, 0] },
              },
            },
          },
        },
      ])
      .session(session)
      .exec();
    return results.map((result) => {
      const totals = {
        date: result._id,
        totalCollected: aggregateInteger(result.total),
        cashCollected: aggregateInteger(result.cash),
        bankCollected: aggregateInteger(result.bank),
        paidOrderCount: aggregateInteger(result.count),
        discountTotal: aggregateInteger(result.discount),
      };
      if (totals.cashCollected + totals.bankCollected !== totals.totalCollected)
        throw new Error('Collected payment methods do not reconcile.');
      return totals;
    });
  }
}
