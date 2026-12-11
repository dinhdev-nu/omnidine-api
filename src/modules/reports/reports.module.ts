import { Module } from '@nestjs/common';
import { OrdersPersistenceModule } from 'src/modules/orders/persistence/orders-persistence.module';
import { PaymentsPersistenceModule } from 'src/modules/payments/persistence/payments-persistence.module';
import { RestaurantsAccessModule } from 'src/modules/restaurants/access/restaurants-access.module';
import { ReportsController } from './reports.controller';
import { ReportsService } from './reports.service';

@Module({
  imports: [OrdersPersistenceModule, PaymentsPersistenceModule, RestaurantsAccessModule],
  controllers: [ReportsController],
  providers: [ReportsService],
})
export class ReportsModule {}
