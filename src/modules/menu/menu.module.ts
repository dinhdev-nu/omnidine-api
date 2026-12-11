import { Module } from '@nestjs/common';
import { NoQueryGuard } from 'src/infrastructure/http/guards/no-query.guard';
import { RestaurantsAccessModule } from 'src/modules/restaurants/access/restaurants-access.module';
import { RestaurantsPersistenceModule } from 'src/modules/restaurants/persistence/restaurants-persistence.module';
import { MenuController } from './menu.controller';
import { MenuService } from './menu.service';
import { MenuPersistenceModule } from './persistence/menu-persistence.module';
import { PublicMenuController } from './public-menu.controller';

@Module({
  imports: [MenuPersistenceModule, RestaurantsPersistenceModule, RestaurantsAccessModule],
  controllers: [MenuController, PublicMenuController],
  providers: [MenuService, NoQueryGuard],
})
export class MenuModule {}
