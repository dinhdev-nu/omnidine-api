import { Controller, Get, Res } from '@nestjs/common';
import type { Response } from 'express';
import { Public } from 'src/infrastructure/http/decorators/public.decorator';
import { RawResponse } from 'src/infrastructure/http/decorators/raw-response.decorator';
import { SkipThrottle } from 'src/infrastructure/http/decorators/skip-throttle.decorator';
import { HealthService } from './health.service';
import type { Probe } from './health.service';

@Controller('health')
@Public()
@SkipThrottle()
@RawResponse()
export class HealthController {
  constructor(private readonly health: HealthService) {}

  @Get()
  liveness(): Probe {
    return this.health.liveness();
  }

  @Get('ready')
  async readiness(@Res({ passthrough: true }) response: Response): Promise<Probe> {
    const probe = await this.health.readiness();
    response.status(probe.status === 'ok' ? 200 : 503);
    return probe;
  }
}
