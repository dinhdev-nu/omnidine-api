import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { MongoModule } from 'src/infrastructure/mongo/mongo.module';
import { OrderRepository } from './order.repository';
import { Order, OrderSchema } from './order.schema';

@Module({
  imports: [MongoModule, MongooseModule.forFeature([{ name: Order.name, schema: OrderSchema }])],
  providers: [OrderRepository],
  exports: [OrderRepository],
})
export class OrdersPersistenceModule {}
