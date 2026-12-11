import { Module } from '@nestjs/common';
import { NoQueryGuard } from 'src/infrastructure/http/guards/no-query.guard';
import { AuthPersistenceModule } from 'src/modules/auth/persistence/auth-persistence.module';
import { RestaurantsPersistenceModule } from 'src/modules/restaurants/persistence/restaurants-persistence.module';
import { UsersPersistenceModule } from 'src/modules/users/persistence/users-persistence.module';
import { AdminController } from './admin.controller';
import { AdminService } from './admin.service';

@Module({
  imports: [AuthPersistenceModule, UsersPersistenceModule, RestaurantsPersistenceModule],
  controllers: [AdminController],
  providers: [AdminService, NoQueryGuard],
})
export class AdminModule {}
