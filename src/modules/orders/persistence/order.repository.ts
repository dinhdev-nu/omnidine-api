import { Injectable } from '@nestjs/common';
import type { OnModuleInit } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import type { ClientSession } from 'mongoose';
import { ORDER_STATUS } from '../order.constants';
import { Order } from './order.schema';
import type { OrderInsert } from './order.schema';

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

  async create(input: OrderInsert, session: ClientSession): Promise<void> {
    await this.orders.create([input], { session });
  }
}
