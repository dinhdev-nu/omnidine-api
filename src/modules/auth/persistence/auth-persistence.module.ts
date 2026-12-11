import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { MongoModule } from 'src/infrastructure/mongo/mongo.module';
import { UserSessionRepository } from './user-session.repository';
import { UserSession, UserSessionSchema } from './user-session.schema';

@Module({
  imports: [
    MongoModule,
    MongooseModule.forFeature([{ name: UserSession.name, schema: UserSessionSchema }]),
  ],
  providers: [UserSessionRepository],
  exports: [UserSessionRepository],
})
export class AuthPersistenceModule {}
