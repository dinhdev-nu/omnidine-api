import { Module } from '@nestjs/common';
import { NoQueryGuard } from 'src/infrastructure/http/guards/no-query.guard';
import { OrdersPersistenceModule } from 'src/modules/orders/persistence/orders-persistence.module';
import { RestaurantsAccessModule } from 'src/modules/restaurants/access/restaurants-access.module';
import { RestaurantsPersistenceModule } from 'src/modules/restaurants/persistence/restaurants-persistence.module';
import { TablesPersistenceModule } from 'src/modules/tables/persistence/tables-persistence.module';
import { UsersPersistenceModule } from 'src/modules/users/persistence/users-persistence.module';
import { CheckoutService } from './checkout.service';
import { CheckoutInputPipe } from './dto/checkout-input.pipe';
import { PaymentsController } from './payments.controller';
import { PaymentsService } from './payments.service';
import { PaymentsPersistenceModule } from './persistence/payments-persistence.module';

@Module({
  imports: [
    PaymentsPersistenceModule,
    OrdersPersistenceModule,
    RestaurantsPersistenceModule,
    TablesPersistenceModule,
    UsersPersistenceModule,
    RestaurantsAccessModule,
  ],
  controllers: [PaymentsController],
  providers: [CheckoutService, PaymentsService, CheckoutInputPipe, NoQueryGuard],
})
export class PaymentsModule {}
