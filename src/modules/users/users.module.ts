import { Module } from '@nestjs/common';
import { UsersPersistenceModule } from './persistence/users-persistence.module';
import { UsersController } from './users.controller';
import { UsersService } from './users.service';
@Module({
  imports: [UsersPersistenceModule],
  controllers: [UsersController],
  providers: [UsersService],
})
export class UsersModule {}
