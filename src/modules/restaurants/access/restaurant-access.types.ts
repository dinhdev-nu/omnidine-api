import type { AuthRequest } from 'src/modules/auth/types/auth.types';

export type RestaurantRole = 'owner' | 'staff';

export type RestaurantCapability =
  | 'restaurant:read'
  | 'restaurant:manage'
  | 'staff:manage'
  | 'menu:read'
  | 'menu:manage'
  | 'menu:availability'
  | 'tables:read'
  | 'tables:manage'
  | 'orders:read'
  | 'orders:discount'
  | 'payments:read'
  | 'reports:read'
  | 'operations:access';

export interface RestaurantAccessContext {
  readonly userId: string;
  readonly restaurantId: string;
  readonly role: RestaurantRole;
  readonly membershipId: string | null;
}

export interface RestaurantRequest extends AuthRequest {
  restaurant?: RestaurantAccessContext;
}
