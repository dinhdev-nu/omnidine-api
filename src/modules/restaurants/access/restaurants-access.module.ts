import { Module } from '@nestjs/common';
import { StaffPersistenceModule } from 'src/modules/staff/persistence/staff-persistence.module';
import { RestaurantsPersistenceModule } from '../persistence/restaurants-persistence.module';
import { RestaurantAccessGuard } from './restaurant-access.guard';
import { RestaurantAccessService } from './restaurant-access.service';

@Module({
  imports: [RestaurantsPersistenceModule, StaffPersistenceModule],
  providers: [RestaurantAccessService, RestaurantAccessGuard],
  exports: [RestaurantAccessService, RestaurantAccessGuard],
})
export class RestaurantsAccessModule {}
