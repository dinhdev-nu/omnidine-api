import { SetMetadata } from '@nestjs/common';
import type { RestaurantCapability } from './restaurant-access.types';

export const RESTAURANT_CAPABILITIES_KEY = 'restaurant-capabilities';

export const RestaurantCapabilities = (
  ...capabilities: RestaurantCapability[]
): MethodDecorator & ClassDecorator => SetMetadata(RESTAURANT_CAPABILITIES_KEY, capabilities);
