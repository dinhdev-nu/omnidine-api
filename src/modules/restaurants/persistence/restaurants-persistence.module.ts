import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { MongoModule } from 'src/infrastructure/mongo/mongo.module';
import { RestaurantRepository } from './restaurant.repository';
import { Restaurant, RestaurantSchema } from './restaurant.schema';

@Module({
  imports: [
    MongoModule,
    MongooseModule.forFeature([{ name: Restaurant.name, schema: RestaurantSchema }]),
  ],
  providers: [RestaurantRepository],
  exports: [RestaurantRepository],
})
export class RestaurantsPersistenceModule {}
