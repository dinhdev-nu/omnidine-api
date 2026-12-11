import { createParamDecorator } from '@nestjs/common';
import type { ExecutionContext } from '@nestjs/common';
import type { RestaurantAccessContext, RestaurantRequest } from './restaurant-access.types';

export const CurrentRestaurant = createParamDecorator(
  (
    field: keyof RestaurantAccessContext | undefined,
    context: ExecutionContext,
  ): RestaurantAccessContext | string | null | undefined => {
    const access = context.switchToHttp().getRequest<RestaurantRequest>().restaurant;
    return field ? access?.[field] : access;
  },
);
