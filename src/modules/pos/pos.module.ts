import { Module } from '@nestjs/common';
import { NoQueryGuard } from 'src/infrastructure/http/guards/no-query.guard';
import { MenuPersistenceModule } from 'src/modules/menu/persistence/menu-persistence.module';
import { RestaurantsAccessModule } from 'src/modules/restaurants/access/restaurants-access.module';
import { RestaurantsPersistenceModule } from 'src/modules/restaurants/persistence/restaurants-persistence.module';
import { TablesPersistenceModule } from 'src/modules/tables/persistence/tables-persistence.module';
import { PosController } from './pos.controller';
import { PosService } from './pos.service';

@Module({
  imports: [
    MenuPersistenceModule,
    RestaurantsAccessModule,
    RestaurantsPersistenceModule,
    TablesPersistenceModule,
  ],
  controllers: [PosController],
  providers: [PosService, NoQueryGuard],
})
export class PosModule {}
