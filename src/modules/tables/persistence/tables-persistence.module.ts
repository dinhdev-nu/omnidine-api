import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { MongoModule } from 'src/infrastructure/mongo/mongo.module';
import { TableRepository } from './table.repository';
import { Table, TableSchema } from './table.schema';

@Module({
  imports: [MongoModule, MongooseModule.forFeature([{ name: Table.name, schema: TableSchema }])],
  providers: [TableRepository],
  exports: [TableRepository],
})
export class TablesPersistenceModule {}
