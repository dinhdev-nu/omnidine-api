import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { MongoModule } from 'src/infrastructure/mongo/mongo.module';
import { PaymentRepository } from './payment.repository';
import { Payment, PaymentSchema } from './payment.schema';

@Module({
  imports: [
    MongoModule,
    MongooseModule.forFeature([{ name: Payment.name, schema: PaymentSchema }]),
  ],
  providers: [PaymentRepository],
  exports: [PaymentRepository],
})
export class PaymentsPersistenceModule {}
