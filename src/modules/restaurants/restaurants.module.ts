import { Module } from '@nestjs/common';
import { NoQueryGuard } from 'src/infrastructure/http/guards/no-query.guard';
import { MenuPersistenceModule } from 'src/modules/menu/persistence/menu-persistence.module';
import { OrdersPersistenceModule } from 'src/modules/orders/persistence/orders-persistence.module';
import { StaffPersistenceModule } from 'src/modules/staff/persistence/staff-persistence.module';
import { RestaurantsAccessModule } from './access/restaurants-access.module';
import { RestaurantsPersistenceModule } from './persistence/restaurants-persistence.module';
import { RestaurantsController } from './restaurants.controller';
import { PublicRestaurantsController } from './public-restaurants.controller';
import { RestaurantsService } from './restaurants.service';
import { WorkspaceController } from './workspace.controller';
import { WorkspaceService } from './workspace.service';

@Module({
  imports: [
    RestaurantsPersistenceModule,
    RestaurantsAccessModule,
    StaffPersistenceModule,
    MenuPersistenceModule,
    OrdersPersistenceModule,
  ],
  controllers: [RestaurantsController, PublicRestaurantsController, WorkspaceController],
  providers: [RestaurantsService, WorkspaceService, NoQueryGuard],
})
export class RestaurantsModule {}
