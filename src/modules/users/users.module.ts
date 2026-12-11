import { Module } from '@nestjs/common';
import { NoQueryGuard } from 'src/infrastructure/http/guards/no-query.guard';
import { UsersPersistenceModule } from './persistence/users-persistence.module';
import { UsersController } from './users.controller';
import { UsersService } from './users.service';
@Module({
  imports: [UsersPersistenceModule],
  controllers: [UsersController],
  providers: [UsersService, NoQueryGuard],
})
export class UsersModule {}
