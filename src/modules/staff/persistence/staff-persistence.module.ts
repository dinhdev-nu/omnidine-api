import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { MongoModule } from 'src/infrastructure/mongo/mongo.module';
import { MembershipRepository } from './membership.repository';
import { Membership, MembershipSchema } from './membership.schema';

@Module({
  imports: [
    MongoModule,
    MongooseModule.forFeature([{ name: Membership.name, schema: MembershipSchema }]),
  ],
  providers: [MembershipRepository],
  exports: [MembershipRepository],
})
export class StaffPersistenceModule {}
