import {
  responseDate,
  nullableResponseDate,
} from 'src/common/utils/response.util';
import { toJsonValue } from 'src/common/utils/json.util';
import { ObjectUtil } from 'src/common/utils/object.util';
import type {
  OperatingHours,
  RestaurantReadModel,
} from '../schemas/restaurant.schema';
import type { RestaurantSearchReadModel } from '../repositories/restaurant.repository';
import type {
  RestaurantLookup,
  RestaurantResponse,
  PublicRestaurantResponse,
  RestaurantDetailsResponse,
  RestaurantOwnerListItemResponse,
  RestaurantSearchItemResponse,
} from '../types/restaurant-read.types';

export function toOperatingHoursResponse(
  hours: OperatingHours,
): OperatingHours {
  const result: OperatingHours = {};
  for (const day of [
    'mon',
    'tue',
    'wed',
    'thu',
    'fri',
    'sat',
    'sun',
  ] as const) {
    const value = hours[day];
    // Hydrated nested paths may exist even when that day has no stored fields.
    if (
      value &&
      (value.open !== undefined ||
        value.close !== undefined ||
        value.closed !== undefined)
    ) {
      result[day] = {
        open: value.open,
        close: value.close,
        closed: value.closed,
      };
    }
  }
  return result;
}

export function toRestaurantResponse(
  value: RestaurantLookup,
): RestaurantResponse {
  return {
    id: value._id.toString(),
    owner_id: value.owner_id.toString(),
    name: value.name,
    slug: value.slug,
    description: value.description,
    cuisine_type: value.cuisine_type,
    price_range: value.price_range,
    logo_url: value.logo_url,
    cover_image_url: value.cover_image_url,
    gallery_urls: value.gallery_urls,
    address: value.address,
    city: value.city,
    district: value.district,
    ward: value.ward,
    latitude: value.latitude,
    longitude: value.longitude,
    location: {
      type: value.location.type,
      coordinates: [...value.location.coordinates],
    },
    phone: value.phone,
    email: value.email,
    website: value.website,
    operating_hours: toOperatingHoursResponse(value.operating_hours),
    timezone: value.timezone,
    currency: value.currency,
    tax_rate: value.tax_rate,
    service_charge_rate: value.service_charge_rate,
    is_published: value.is_published,
    accepts_online_orders: value.accepts_online_orders,
    settings: toJsonValue(value.settings),
    deleted_at: nullableResponseDate(value.deleted_at),
    created_at: responseDate(value.created_at),
    updated_at: responseDate(value.updated_at),
  };
}

export function toPublicRestaurantResponse(
  value: RestaurantLookup,
): PublicRestaurantResponse {
  return ObjectUtil.omit(toRestaurantResponse(value), ['owner_id', 'settings']);
}

export function toRestaurantDetailsResponse(
  value: RestaurantLookup,
  isOwner: boolean,
): RestaurantDetailsResponse {
  const response = toRestaurantResponse(value);
  return isOwner
    ? response
    : ObjectUtil.omit(response, [
        'tax_rate',
        'service_charge_rate',
        'settings',
      ]);
}

export function toRestaurantOwnerListItemResponse(
  value: RestaurantReadModel,
): RestaurantOwnerListItemResponse {
  return {
    id: value._id.toString(),
    name: value.name,
    email: value.email,
    phone: value.phone,
    website: value.website,
    cuisine_type: value.cuisine_type,
    city: value.city,
    operating_hours: toOperatingHoursResponse(value.operating_hours),
    slug: value.slug,
    is_published: value.is_published,
    accepts_online_orders: value.accepts_online_orders,
    logo_url: value.logo_url,
    created_at: responseDate(value.created_at),
  };
}

export function toRestaurantSearchItemResponse(
  value: RestaurantSearchReadModel,
): RestaurantSearchItemResponse {
  return {
    id: value._id.toString(),
    name: value.name,
    slug: value.slug,
    description: value.description,
    cuisine_type: value.cuisine_type,
    price_range: value.price_range,
    logo_url: value.logo_url,
    cover_image_url: value.cover_image_url,
    address: value.address,
    city: value.city,
    district: value.district,
    ward: value.ward,
    latitude: value.latitude,
    longitude: value.longitude,
    phone: value.phone,
    operating_hours: toOperatingHoursResponse(value.operating_hours),
    accepts_online_orders: value.accepts_online_orders,
    distance_km: value.distance_km,
  };
}
