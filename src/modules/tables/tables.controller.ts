import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { Types } from 'mongoose';
import { NoQueryGuard } from 'src/infrastructure/http/guards/no-query.guard';
import { ObjectIdPipe } from 'src/infrastructure/http/pipes/object-id.pipe';
import { CurrentActor } from 'src/modules/auth/decorators/current-actor.decorator';
import type { AuthActor } from 'src/modules/auth/types/auth.types';
import { RestaurantCapabilities } from 'src/modules/restaurants/access/restaurant-capabilities.decorator';
import { CreateTableDto } from './dto/create-table.dto';
import { ListTablesQueryDto } from './dto/list-tables-query.dto';
import { RotateTableQrDto } from './dto/rotate-table-qr.dto';
import { SetTableActiveDto } from './dto/set-table-active.dto';
import { UpdateTableDto } from './dto/update-table.dto';
import type {
  ActiveOrderResponse,
  TablePageResponse,
  TableResponse,
} from './table-response.mapper';
import { TablesService } from './tables.service';

@Controller('restaurants/:restaurantId/tables')
export class TablesController {
  constructor(private readonly tables: TablesService) {}

  @Post()
  @HttpCode(201)
  @UseGuards(NoQueryGuard)
  @RestaurantCapabilities('tables:manage')
  create(
    @CurrentActor() actor: AuthActor,
    @Param('restaurantId', ObjectIdPipe) restaurantId: Types.ObjectId,
    @Body() dto: CreateTableDto,
  ): Promise<TableResponse> {
    return this.tables.create(actor, restaurantId, dto);
  }

  @Get()
  @RestaurantCapabilities('tables:read')
  list(
    @CurrentActor() actor: AuthActor,
    @Param('restaurantId', ObjectIdPipe) restaurantId: Types.ObjectId,
    @Query() query: ListTablesQueryDto,
  ): Promise<TablePageResponse> {
    return this.tables.list(actor, restaurantId, query);
  }

  @Get(':tableId')
  @UseGuards(NoQueryGuard)
  @RestaurantCapabilities('tables:read')
  get(
    @CurrentActor() actor: AuthActor,
    @Param('restaurantId', ObjectIdPipe) restaurantId: Types.ObjectId,
    @Param('tableId', ObjectIdPipe) tableId: Types.ObjectId,
  ): Promise<TableResponse> {
    return this.tables.get(actor, restaurantId, tableId);
  }

  @Patch(':tableId')
  @UseGuards(NoQueryGuard)
  @RestaurantCapabilities('tables:manage')
  update(
    @CurrentActor() actor: AuthActor,
    @Param('restaurantId', ObjectIdPipe) restaurantId: Types.ObjectId,
    @Param('tableId', ObjectIdPipe) tableId: Types.ObjectId,
    @Body() dto: UpdateTableDto,
  ): Promise<TableResponse> {
    return this.tables.update(actor, restaurantId, tableId, dto);
  }

  @Patch(':tableId/toggle')
  @UseGuards(NoQueryGuard)
  @RestaurantCapabilities('tables:manage')
  setActive(
    @CurrentActor() actor: AuthActor,
    @Param('restaurantId', ObjectIdPipe) restaurantId: Types.ObjectId,
    @Param('tableId', ObjectIdPipe) tableId: Types.ObjectId,
    @Body() dto: SetTableActiveDto,
  ): Promise<TableResponse> {
    return this.tables.setActive(actor, restaurantId, tableId, dto.is_active);
  }

  @Post(':tableId/qr')
  @HttpCode(200)
  @UseGuards(NoQueryGuard)
  @RestaurantCapabilities('tables:manage')
  rotateQr(
    @CurrentActor() actor: AuthActor,
    @Param('restaurantId', ObjectIdPipe) restaurantId: Types.ObjectId,
    @Param('tableId', ObjectIdPipe) tableId: Types.ObjectId,
    @Body() dto: RotateTableQrDto,
  ): Promise<TableResponse> {
    return this.tables.rotateQr(actor, restaurantId, tableId, dto.expected_qr_code);
  }

  @Get(':tableId/active-order')
  @UseGuards(NoQueryGuard)
  @RestaurantCapabilities('tables:read')
  activeOrder(
    @CurrentActor() actor: AuthActor,
    @Param('restaurantId', ObjectIdPipe) restaurantId: Types.ObjectId,
    @Param('tableId', ObjectIdPipe) tableId: Types.ObjectId,
  ): Promise<ActiveOrderResponse> {
    return this.tables.activeOrder(actor, restaurantId, tableId);
  }
}
