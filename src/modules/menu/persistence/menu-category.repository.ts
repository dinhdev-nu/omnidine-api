import { Injectable } from '@nestjs/common';
import type { OnModuleInit } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { MenuCategory } from './menu-category.schema';

@Injectable()
export class MenuCategoryRepository implements OnModuleInit {
  constructor(@InjectModel(MenuCategory.name) private readonly categories: Model<MenuCategory>) {}

  async onModuleInit(): Promise<void> {
    await this.categories.init();
  }
}
