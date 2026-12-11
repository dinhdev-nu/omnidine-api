import { Module } from '@nestjs/common';
import { NoQueryGuard } from 'src/infrastructure/http/guards/no-query.guard';
import { MenuPersistenceModule } from 'src/modules/menu/persistence/menu-persistence.module';
import { RestaurantsAccessModule } from 'src/modules/restaurants/access/restaurants-access.module';
import { RestaurantsPersistenceModule } from 'src/modules/restaurants/persistence/restaurants-persistence.module';
import { TablesPersistenceModule } from 'src/modules/tables/persistence/tables-persistence.module';
import { OrdersController } from './orders.controller';
import { OrdersPersistenceModule } from './persistence/orders-persistence.module';
import { PublicOrdersController } from './public-orders.controller';
import { OrderCreationService } from './services/order-creation.service';
import { OrderMutationService } from './services/order-mutation.service';
import { OrderQueryService } from './services/order-query.service';

@Module({
  imports: [
    OrdersPersistenceModule,
    RestaurantsPersistenceModule,
    MenuPersistenceModule,
    TablesPersistenceModule,
    RestaurantsAccessModule,
  ],
  controllers: [OrdersController, PublicOrdersController],
  providers: [OrderCreationService, OrderMutationService, OrderQueryService, NoQueryGuard],
})
export class OrdersModule {}
