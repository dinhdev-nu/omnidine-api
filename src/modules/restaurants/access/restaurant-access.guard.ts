import { Injectable } from '@nestjs/common';
import type { CanActivate, ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Types } from 'mongoose';
import { ERROR_CODES } from 'src/infrastructure/http/constants/error-codes';
import { IS_PUBLIC_KEY } from 'src/infrastructure/http/decorators/public.decorator';
import { ApiException } from 'src/infrastructure/http/exceptions/api.exception';
import { RESTAURANT_CAPABILITIES_KEY } from './restaurant-capabilities.decorator';
import { RestaurantAccessService } from './restaurant-access.service';
import type { RestaurantCapability, RestaurantRequest } from './restaurant-access.types';

@Injectable()
export class RestaurantAccessGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly access: RestaurantAccessService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const targets = [context.getHandler(), context.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, targets)) return true;
    const capabilities = this.reflector.getAllAndOverride<RestaurantCapability[]>(
      RESTAURANT_CAPABILITIES_KEY,
      targets,
    );
    if (!capabilities?.length) return true;
    const request = context.switchToHttp().getRequest<RestaurantRequest>();
    if (!request.actor)
      throw new ApiException(401, ERROR_CODES.UNAUTHORIZED, 'Authentication is required.');
    const restaurantId = request.params.restaurantId;
    if (typeof restaurantId !== 'string' || !/^[a-f\d]{24}$/iu.test(restaurantId))
      throw new ApiException(400, ERROR_CODES.INVALID_ID, 'Invalid restaurant ID.');
    request.restaurant = await this.access.resolve(
      request.actor,
      new Types.ObjectId(restaurantId),
      capabilities,
    );
    return true;
  }
}
