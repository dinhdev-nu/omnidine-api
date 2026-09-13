import type { JsonSerialized } from 'src/common/types/json-serialized.type';
import type { RestaurantReadModel } from '../schemas/restaurant.schema';
import type { RestaurantDocumentResponseDto } from '../dto/restaurant.dto';
import type { RestaurantSearchReadModel } from '../repositories/restaurant.repository';
import type { IPaginatedResult } from 'src/common/interfaces/paginated-result.interface';

// This cache serves business lookups, so it keeps Mongo field names.
export type CachedRestaurant = JsonSerialized<RestaurantReadModel>;
export type RestaurantLookup = RestaurantReadModel | CachedRestaurant;
export type RestaurantResponse = RestaurantDocumentResponseDto;
export type PublicRestaurantResponse = Omit<
  RestaurantResponse,
  'owner_id' | 'settings'
>;
export type RestaurantDetailsResponse = Omit<
  RestaurantResponse,
  'tax_rate' | 'service_charge_rate' | 'settings'
> &
  Partial<
    Pick<RestaurantResponse, 'tax_rate' | 'service_charge_rate' | 'settings'>
  >;
export type RestaurantOwnerListItemResponse = Pick<
  RestaurantResponse,
  | 'id'
  | 'name'
  | 'email'
  | 'phone'
  | 'website'
  | 'cuisine_type'
  | 'city'
  | 'operating_hours'
  | 'slug'
  | 'is_published'
  | 'accepts_online_orders'
  | 'logo_url'
  | 'created_at'
>;
export type RestaurantOwnerListResponse =
  IPaginatedResult<RestaurantOwnerListItemResponse>;
export type RestaurantSearchItemResponse = { id: string } & JsonSerialized<
  Pick<
    RestaurantSearchReadModel,
    | 'name'
    | 'slug'
    | 'description'
    | 'cuisine_type'
    | 'price_range'
    | 'logo_url'
    | 'cover_image_url'
    | 'address'
    | 'city'
    | 'district'
    | 'ward'
    | 'latitude'
    | 'longitude'
    | 'phone'
    | 'operating_hours'
    | 'accepts_online_orders'
    | 'distance_km'
  >
>;
export type RestaurantSearchResponse =
  IPaginatedResult<RestaurantSearchItemResponse>;
