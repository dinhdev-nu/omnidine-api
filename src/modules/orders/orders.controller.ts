import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  Param,
  Patch,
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
import { AddOrderItemsDto } from './dto/add-order-items.dto';
import { CancelOrderDto } from './dto/cancel-order.dto';
import { ConfirmOrderDto } from './dto/confirm-order.dto';
import { CreatePosOrderDto } from './dto/create-pos-order.dto';
import { ListOrdersQueryDto } from './dto/list-orders-query.dto';
import { ProgressOrderItemDto } from './dto/progress-order-item.dto';
import { SetOrderDiscountDto } from './dto/set-order-discount.dto';
import { UpdateOrderItemDto } from './dto/update-order-item.dto';
import type { OrderResponse } from './mappers/order-response.mapper';
import { OrderCreationService } from './services/order-creation.service';
import type { PosCreateResponse } from './services/order-creation.service';
import { OrderMutationService } from './services/order-mutation.service';
import { OrderQueryService } from './services/order-query.service';
import type { OrderPageResponse } from './services/order-query.service';

@Controller('restaurants/:restaurantId/orders')
export class OrdersController {
  constructor(
    private readonly creation: OrderCreationService,
    private readonly query: OrderQueryService,
    private readonly mutation: OrderMutationService,
  ) {}

  @Post()
  @HttpCode(201)
  @RestaurantCapabilities('orders:read')
  @UseGuards(NoQueryGuard)
  async create(
    @CurrentActor() actor: AuthActor,
    @Param('restaurantId', ObjectIdPipe) restaurantId: Types.ObjectId,
    @Body() dto: CreatePosOrderDto,
    @Res({ passthrough: true }) response: Response,
    @Headers('x-order-quote') quote?: string,
  ): Promise<PosCreateResponse> {
    const result = await this.creation.createPos(actor, restaurantId, dto, quote);
    response.status(result.idempotent ? 200 : 201);
    return result;
  }

  @Get()
  @RestaurantCapabilities('orders:read')
  list(
    @CurrentActor() actor: AuthActor,
    @Param('restaurantId', ObjectIdPipe) restaurantId: Types.ObjectId,
    @Query() dto: ListOrdersQueryDto,
  ): Promise<OrderPageResponse> {
    return this.query.list(actor, restaurantId, dto);
  }

  @Get(':orderId')
  @RestaurantCapabilities('orders:read')
  @UseGuards(NoQueryGuard)
  get(
    @CurrentActor() actor: AuthActor,
    @Param('restaurantId', ObjectIdPipe) restaurantId: Types.ObjectId,
    @Param('orderId', ObjectIdPipe) orderId: Types.ObjectId,
  ): Promise<OrderResponse> {
    return this.query.get(actor, restaurantId, orderId);
  }

  @Patch(':orderId/status')
  @RestaurantCapabilities('operations:access')
  @UseGuards(NoQueryGuard)
  confirm(
    @CurrentActor() actor: AuthActor,
    @Param('restaurantId', ObjectIdPipe) restaurantId: Types.ObjectId,
    @Param('orderId', ObjectIdPipe) orderId: Types.ObjectId,
    @Body() dto: ConfirmOrderDto,
  ): Promise<OrderResponse> {
    return this.mutation.confirm(actor, restaurantId, orderId, dto);
  }

  @Post(':orderId/items')
  @HttpCode(200)
  @RestaurantCapabilities('operations:access')
  @UseGuards(NoQueryGuard)
  addItems(
    @CurrentActor() actor: AuthActor,
    @Param('restaurantId', ObjectIdPipe) restaurantId: Types.ObjectId,
    @Param('orderId', ObjectIdPipe) orderId: Types.ObjectId,
    @Body() dto: AddOrderItemsDto,
    @Headers('x-order-quote') quote?: string,
  ): Promise<OrderResponse> {
    return this.mutation.addItems(actor, restaurantId, orderId, dto, quote);
  }

  @Patch(':orderId/items/:orderItemId')
  @RestaurantCapabilities('operations:access')
  @UseGuards(NoQueryGuard)
  updateItem(
    @CurrentActor() actor: AuthActor,
    @Param('restaurantId', ObjectIdPipe) restaurantId: Types.ObjectId,
    @Param('orderId', ObjectIdPipe) orderId: Types.ObjectId,
    @Param('orderItemId', ObjectIdPipe) itemId: Types.ObjectId,
    @Body() dto: UpdateOrderItemDto,
  ): Promise<OrderResponse> {
    return this.mutation.updateItem(actor, restaurantId, orderId, itemId, dto);
  }

  @Patch(':orderId/items/:orderItemId/status')
  @RestaurantCapabilities('operations:access')
  @UseGuards(NoQueryGuard)
  progressItem(
    @CurrentActor() actor: AuthActor,
    @Param('restaurantId', ObjectIdPipe) restaurantId: Types.ObjectId,
    @Param('orderId', ObjectIdPipe) orderId: Types.ObjectId,
    @Param('orderItemId', ObjectIdPipe) itemId: Types.ObjectId,
    @Body() dto: ProgressOrderItemDto,
  ): Promise<OrderResponse> {
    return this.mutation.progressItem(actor, restaurantId, orderId, itemId, dto);
  }

  @Delete(':orderId/items/:orderItemId')
  @RestaurantCapabilities('operations:access')
  @UseGuards(NoQueryGuard)
  cancelItem(
    @CurrentActor() actor: AuthActor,
    @Param('restaurantId', ObjectIdPipe) restaurantId: Types.ObjectId,
    @Param('orderId', ObjectIdPipe) orderId: Types.ObjectId,
    @Param('orderItemId', ObjectIdPipe) itemId: Types.ObjectId,
    @Body() dto: CancelOrderDto,
  ): Promise<OrderResponse> {
    return this.mutation.cancelItem(actor, restaurantId, orderId, itemId, dto);
  }

  @Patch(':orderId/cancel')
  @RestaurantCapabilities('operations:access')
  @UseGuards(NoQueryGuard)
  cancel(
    @CurrentActor() actor: AuthActor,
    @Param('restaurantId', ObjectIdPipe) restaurantId: Types.ObjectId,
    @Param('orderId', ObjectIdPipe) orderId: Types.ObjectId,
    @Body() dto: CancelOrderDto,
  ): Promise<OrderResponse> {
    return this.mutation.cancel(actor, restaurantId, orderId, dto);
  }

  @Patch(':orderId/discount')
  @RestaurantCapabilities('orders:discount')
  @UseGuards(NoQueryGuard)
  setDiscount(
    @CurrentActor() actor: AuthActor,
    @Param('restaurantId', ObjectIdPipe) restaurantId: Types.ObjectId,
    @Param('orderId', ObjectIdPipe) orderId: Types.ObjectId,
    @Body() dto: SetOrderDiscountDto,
  ): Promise<OrderResponse> {
    return this.mutation.setDiscount(actor, restaurantId, orderId, dto);
  }
}
