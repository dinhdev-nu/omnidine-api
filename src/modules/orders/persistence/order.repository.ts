import { Injectable } from '@nestjs/common';
import type { OnModuleInit } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import type { ClientSession } from 'mongoose';
import { ORDER_STATUS } from '../order.constants';
import { Order } from './order.schema';
import type { OrderRecord } from './order.schema';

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
