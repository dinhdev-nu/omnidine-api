import { Controller, Get, Param, UseGuards } from '@nestjs/common';
import { Public } from 'src/infrastructure/http/decorators/public.decorator';
import { NoQueryGuard } from 'src/infrastructure/http/guards/no-query.guard';
import { CheckSlugDto } from 'src/modules/restaurants/dto/check-slug.dto';
import type { PublicMenuResponse } from './menu-response.mapper';
import { MenuService } from './menu.service';

@Controller('public/restaurants/:slug/menu')
@Public()
@UseGuards(NoQueryGuard)
export class PublicMenuController {
  constructor(private readonly menu: MenuService) {}

  @Get()
  get(@Param() params: CheckSlugDto): Promise<PublicMenuResponse> {
    return this.menu.getPublicMenu(params.slug);
  }
}
