import { Module } from '@nestjs/common';
import { NoQueryGuard } from 'src/infrastructure/http/guards/no-query.guard';
import { RestaurantsAccessModule } from 'src/modules/restaurants/access/restaurants-access.module';
import { RestaurantsPersistenceModule } from 'src/modules/restaurants/persistence/restaurants-persistence.module';
import { UsersPersistenceModule } from 'src/modules/users/persistence/users-persistence.module';
import { MyInvitationsController } from './my-invitations.controller';
import { StaffPersistenceModule } from './persistence/staff-persistence.module';
import { StaffController } from './staff.controller';
import { StaffService } from './staff.service';

@Module({
  imports: [
    StaffPersistenceModule,
    UsersPersistenceModule,
    RestaurantsPersistenceModule,
    RestaurantsAccessModule,
  ],
  controllers: [StaffController, MyInvitationsController],
  providers: [StaffService, NoQueryGuard],
})
export class StaffModule {}
