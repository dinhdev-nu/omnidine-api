import { Injectable } from '@nestjs/common';
import type { OnModuleInit } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import type { ClientSession, FilterQuery } from 'mongoose';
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
}
