import { Module } from '@nestjs/common';
import { NoQueryGuard } from 'src/infrastructure/http/guards/no-query.guard';
import { StorageModule } from 'src/infrastructure/storage/storage.module';
import { MenuPersistenceModule } from 'src/modules/menu/persistence/menu-persistence.module';
import { RestaurantsAccessModule } from 'src/modules/restaurants/access/restaurants-access.module';
import { RestaurantsPersistenceModule } from 'src/modules/restaurants/persistence/restaurants-persistence.module';
import { MediaController } from './media.controller';
import { MediaService } from './media.service';

@Module({
  imports: [
    MenuPersistenceModule,
    RestaurantsPersistenceModule,
    RestaurantsAccessModule,
    StorageModule,
  ],
  controllers: [MediaController],
  providers: [MediaService, NoQueryGuard],
})
export class MediaModule {}
