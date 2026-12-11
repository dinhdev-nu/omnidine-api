import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { MongoModule } from 'src/infrastructure/mongo/mongo.module';
import { MenuCategoryRepository } from './menu-category.repository';
import { MenuCategory, MenuCategorySchema } from './menu-category.schema';
import { MenuItemRepository } from './menu-item.repository';
import { MenuItem, MenuItemSchema } from './menu-item.schema';

@Module({
  imports: [
    MongoModule,
    MongooseModule.forFeature([
      { name: MenuCategory.name, schema: MenuCategorySchema },
      { name: MenuItem.name, schema: MenuItemSchema },
    ]),
  ],
  providers: [MenuCategoryRepository, MenuItemRepository],
  exports: [MenuCategoryRepository, MenuItemRepository],
})
export class MenuPersistenceModule {}
