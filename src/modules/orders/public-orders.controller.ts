import { Body, Controller, Headers, HttpCode, Post, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import { Public } from 'src/infrastructure/http/decorators/public.decorator';
import { NoQueryGuard } from 'src/infrastructure/http/guards/no-query.guard';
import { ThrottleCustom } from 'src/infrastructure/throttling/throttle-custom.decorator';
import { CreateQrOrderDto } from './dto/create-qr-order.dto';
import { OrderCreationService } from './services/order-creation.service';
import type { QrCreateResponse } from './services/order-creation.service';

@Controller('public/orders')
@Public()
@UseGuards(NoQueryGuard)
export class PublicOrdersController {
  constructor(private readonly creation: OrderCreationService) {}

  @Post()
  @HttpCode(201)
  @ThrottleCustom('public-order', { limit: 'public_order_limit', ttl: 'public_order_ttl' })
  async create(
    @Body() dto: CreateQrOrderDto,
    @Res({ passthrough: true }) response: Response,
    @Headers('x-order-quote') quote?: string,
  ): Promise<QrCreateResponse> {
    const result = await this.creation.createQr(dto, quote);
    response.status(result.idempotent ? 200 : 201);
    return result;
  }
}
