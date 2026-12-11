import {
  Controller,
  HttpCode,
  Param,
  Post,
  Req,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import type {} from 'multer';
import { Types } from 'mongoose';
import { NoQueryGuard } from 'src/infrastructure/http/guards/no-query.guard';
import { BoundedMultipartInterceptor } from 'src/infrastructure/http/interceptors/bounded-multipart.interceptor';
import { ObjectIdPipe } from 'src/infrastructure/http/pipes/object-id.pipe';
import type { HttpRequest } from 'src/infrastructure/http/types/http.types';
import { CurrentActor } from 'src/modules/auth/decorators/current-actor.decorator';
import type { AuthActor } from 'src/modules/auth/types/auth.types';
import type { MenuItemResponse } from 'src/modules/menu/menu-response.mapper';
import { RestaurantCapabilities } from 'src/modules/restaurants/access/restaurant-capabilities.decorator';
import type { RestaurantResponse } from 'src/modules/restaurants/restaurant-response.mapper';
import { MediaService } from './media.service';

@Controller('restaurants/:restaurantId')
@RestaurantCapabilities('restaurant:manage', 'operations:access')
@UseGuards(NoQueryGuard)
export class MediaController {
  constructor(private readonly media: MediaService) {}

  @Post('image')
  @HttpCode(200)
  @UseInterceptors(BoundedMultipartInterceptor('file'))
  uploadRestaurant(
    @CurrentActor() actor: AuthActor,
    @Param('restaurantId', ObjectIdPipe) restaurantId: Types.ObjectId,
    @UploadedFile() file: Express.Multer.File | undefined,
    @Req() request: HttpRequest,
  ): Promise<RestaurantResponse> {
    return this.media.uploadRestaurant(actor, restaurantId, file, request.correlationId);
  }

  @Post('menu/items/:itemId/image')
  @HttpCode(200)
  @UseInterceptors(BoundedMultipartInterceptor('file'))
  uploadMenuItem(
    @CurrentActor() actor: AuthActor,
    @Param('restaurantId', ObjectIdPipe) restaurantId: Types.ObjectId,
    @Param('itemId', ObjectIdPipe) itemId: Types.ObjectId,
    @UploadedFile() file: Express.Multer.File | undefined,
    @Req() request: HttpRequest,
  ): Promise<MenuItemResponse> {
    return this.media.uploadMenuItem(actor, restaurantId, itemId, file, request.correlationId);
  }
}
