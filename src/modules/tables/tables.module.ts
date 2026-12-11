import { Module } from '@nestjs/common';
import { NoQueryGuard } from 'src/infrastructure/http/guards/no-query.guard';
import { MenuPersistenceModule } from 'src/modules/menu/persistence/menu-persistence.module';
import { OrdersPersistenceModule } from 'src/modules/orders/persistence/orders-persistence.module';
import { RestaurantsAccessModule } from 'src/modules/restaurants/access/restaurants-access.module';
import { RestaurantsPersistenceModule } from 'src/modules/restaurants/persistence/restaurants-persistence.module';
import { TablesPersistenceModule } from './persistence/tables-persistence.module';
import { PublicTablesController } from './public-tables.controller';
import { TablesController } from './tables.controller';
import { TablesService } from './tables.service';

@Module({
  imports: [
    TablesPersistenceModule,
    OrdersPersistenceModule,
    RestaurantsPersistenceModule,
    RestaurantsAccessModule,
    MenuPersistenceModule,
  ],
  controllers: [TablesController, PublicTablesController],
  providers: [TablesService, NoQueryGuard],
})
export class TablesModule {}
