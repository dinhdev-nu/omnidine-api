import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { Types } from 'mongoose';
import { NoQueryGuard } from 'src/infrastructure/http/guards/no-query.guard';
import { ObjectIdPipe } from 'src/infrastructure/http/pipes/object-id.pipe';
import { CurrentActor } from 'src/modules/auth/decorators/current-actor.decorator';
import type { AuthActor } from 'src/modules/auth/types/auth.types';
import { RestaurantCapabilities } from 'src/modules/restaurants/access/restaurant-capabilities.decorator';
import { CheckoutService } from './checkout.service';
import type { CheckoutResponse } from './checkout.service';
import { CheckoutInputPipe } from './dto/checkout-input.pipe';
import type { CheckoutDto } from './dto/checkout.dto';
import { ListPaymentsQueryDto } from './dto/list-payments-query.dto';
import type { PaymentResponse } from './payment-response.mapper';
import { PaymentsService } from './payments.service';
import type { PaymentPageResponse } from './payments.service';

@Controller('restaurants/:restaurantId')
@RestaurantCapabilities('payments:read')
export class PaymentsController {
  constructor(
    private readonly checkoutService: CheckoutService,
    private readonly payments: PaymentsService,
  ) {}

  @Post('orders/:orderId/payments')
  @HttpCode(201)
  @UseGuards(NoQueryGuard)
  async checkout(
    @CurrentActor() actor: AuthActor,
    @Param('restaurantId', ObjectIdPipe) restaurantId: Types.ObjectId,
    @Param('orderId', ObjectIdPipe) orderId: Types.ObjectId,
    @Body(CheckoutInputPipe) dto: CheckoutDto,
    @Res({ passthrough: true }) response: Response,
  ): Promise<CheckoutResponse> {
    const result = await this.checkoutService.checkout(actor, restaurantId, orderId, dto);
    response.status(result.idempotent ? 200 : 201);
    return result;
  }

  @Get('payments')
  list(
    @CurrentActor() actor: AuthActor,
    @Param('restaurantId', ObjectIdPipe) restaurantId: Types.ObjectId,
    @Query() query: ListPaymentsQueryDto,
  ): Promise<PaymentPageResponse> {
    return this.payments.list(actor, restaurantId, query);
  }

  @Get('payments/:paymentId')
  @UseGuards(NoQueryGuard)
  get(
    @CurrentActor() actor: AuthActor,
    @Param('restaurantId', ObjectIdPipe) restaurantId: Types.ObjectId,
    @Param('paymentId', ObjectIdPipe) paymentId: Types.ObjectId,
  ): Promise<PaymentResponse> {
    return this.payments.get(actor, restaurantId, paymentId);
  }
}
