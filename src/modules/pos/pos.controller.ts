import { Controller, Get, Param, UseGuards } from '@nestjs/common';
import { NoQueryGuard } from 'src/infrastructure/http/guards/no-query.guard';
import { CurrentActor } from 'src/modules/auth/decorators/current-actor.decorator';
import type { AuthActor } from 'src/modules/auth/types/auth.types';
import { CheckSlugDto } from 'src/modules/restaurants/dto/check-slug.dto';
import { PosService } from './pos.service';
import type { PosInitResponse } from './pos.service';

@Controller('restaurants/:slug/pos/init')
@UseGuards(NoQueryGuard)
export class PosController {
  constructor(private readonly pos: PosService) {}

  @Get()
  init(@CurrentActor() actor: AuthActor, @Param() params: CheckSlugDto): Promise<PosInitResponse> {
    return this.pos.init(actor, params.slug);
  }
}
