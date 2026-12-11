import { APP_CURRENCY, BUSINESS_TIMEZONE } from 'src/config/business.constants';
import type { HoursSlot } from './domain/operating-hours';
import type { OrderingResult } from './domain/receiving-policy';
import type { RestaurantRecord } from './persistence/restaurant.schema';
import type { PlatformStatus } from './restaurant.constants';

export interface RestaurantResponse {
  id: string;
  owner_id: string;
  name: string;
  slug: string;
  address: string;
  city: string;
  phone: string | null;
  description: string | null;
  logo_url: string | null;
  operating_hours: HoursSlot[] | null;
  is_published: boolean;
  accepts_orders: boolean;
  platform_status: PlatformStatus;
  platform_status_reason: string | null;
  currency: typeof APP_CURRENCY;
  timezone: typeof BUSINESS_TIMEZONE;
  tax_rate: number;
  service_charge_rate: number;
  deleted_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface RestaurantPageResponse {
  data: RestaurantResponse[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    total_pages: number;
  };
}

export interface WorkspaceResponse {
  restaurant: RestaurantResponse;
  role: 'owner' | 'staff';
  membership_id: string | null;
}

export interface WorkspacePageResponse {
  data: WorkspaceResponse[];
  pagination: RestaurantPageResponse['pagination'];
}

export interface PublicRestaurantResponse {
  id: string;
  name: string;
  slug: string;
  address: string;
  city: string;
  phone: string | null;
  description: string | null;
  logo_url: string | null;
  operating_hours: HoursSlot[] | null;
  currency: typeof APP_CURRENCY;
  tax_rate: number;
  service_charge_rate: number;
  ordering: OrderingResult;
}

export function toPublicRestaurantResponse(
  restaurant: RestaurantRecord,
  ordering: OrderingResult,
): PublicRestaurantResponse {
  return {
    id: restaurant._id.toHexString(),
    name: restaurant.name,
    slug: restaurant.slug,
    address: restaurant.address,
    city: restaurant.city,
    phone: restaurant.phone,
    description: restaurant.description,
    logo_url: restaurant.logo_url,
    operating_hours:
      restaurant.operating_hours?.map((slot) => ({
        day: slot.day,
        is_closed: slot.is_closed,
        ...(slot.open_time === undefined ? {} : { open_time: slot.open_time }),
        ...(slot.close_time === undefined ? {} : { close_time: slot.close_time }),
      })) ?? null,
    currency: APP_CURRENCY,
    tax_rate: restaurant.tax_rate,
    service_charge_rate: restaurant.service_charge_rate,
    ordering,
  };
}

export function toRestaurantResponse(restaurant: RestaurantRecord): RestaurantResponse {
  return {
    id: restaurant._id.toHexString(),
    owner_id: restaurant.owner_id.toHexString(),
    name: restaurant.name,
    slug: restaurant.slug,
    address: restaurant.address,
    city: restaurant.city,
    phone: restaurant.phone,
    description: restaurant.description,
    logo_url: restaurant.logo_url,
    operating_hours:
      restaurant.operating_hours?.map((slot) => ({
        day: slot.day,
        is_closed: slot.is_closed,
        ...(slot.open_time === undefined ? {} : { open_time: slot.open_time }),
        ...(slot.close_time === undefined ? {} : { close_time: slot.close_time }),
      })) ?? null,
    is_published: restaurant.is_published,
    accepts_orders: restaurant.accepts_orders,
    platform_status: restaurant.platform_status,
    platform_status_reason: restaurant.platform_status_reason,
    currency: APP_CURRENCY,
    timezone: BUSINESS_TIMEZONE,
    tax_rate: restaurant.tax_rate,
    service_charge_rate: restaurant.service_charge_rate,
    deleted_at: restaurant.deleted_at?.toISOString() ?? null,
    created_at: restaurant.created_at.toISOString(),
    updated_at: restaurant.updated_at.toISOString(),
  };
}
