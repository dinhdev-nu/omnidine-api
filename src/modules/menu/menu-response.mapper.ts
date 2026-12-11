import type { PublicRestaurantResponse } from 'src/modules/restaurants/restaurant-response.mapper';
import type { MenuCategoryRecord } from './persistence/menu-category.schema';
import type { MenuItemRecord } from './persistence/menu-item.schema';

export interface CategoryResponse {
  id: string;
  restaurant_id: string;
  name: string;
  description: string | null;
  sort_order: number;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface MenuItemResponse {
  id: string;
  restaurant_id: string;
  category_id: string;
  name: string;
  description: string | null;
  base_price: number;
  image_url: string | null;
  is_available: boolean;
  sort_order: number;
  deleted_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface CategoryPageResponse {
  data: CategoryResponse[];
  pagination: { page: number; limit: number; total: number; total_pages: number };
}

export interface MenuItemPageResponse {
  data: MenuItemResponse[];
  pagination: CategoryPageResponse['pagination'];
}

export interface PublicCategoryResponse {
  id: string;
  name: string;
  description: string | null;
  sort_order: number;
}

export interface PublicMenuItemResponse {
  id: string;
  category_id: string;
  name: string;
  description: string | null;
  base_price: number;
  image_url: string | null;
  is_available: boolean;
  sort_order: number;
}

export interface PublicMenuResponse {
  restaurant: PublicRestaurantResponse;
  categories: PublicCategoryResponse[];
  items: PublicMenuItemResponse[];
}

export function toCategoryResponse(category: MenuCategoryRecord): CategoryResponse {
  return {
    id: category._id.toHexString(),
    restaurant_id: category.restaurant_id.toHexString(),
    name: category.name,
    description: category.description,
    sort_order: category.sort_order,
    is_active: category.is_active,
    created_at: category.created_at.toISOString(),
    updated_at: category.updated_at.toISOString(),
  };
}

export function toMenuItemResponse(item: MenuItemRecord): MenuItemResponse {
  return {
    id: item._id.toHexString(),
    restaurant_id: item.restaurant_id.toHexString(),
    category_id: item.category_id.toHexString(),
    name: item.name,
    description: item.description,
    base_price: item.base_price,
    image_url: item.image_url,
    is_available: item.is_available,
    sort_order: item.sort_order,
    deleted_at: item.deleted_at?.toISOString() ?? null,
    created_at: item.created_at.toISOString(),
    updated_at: item.updated_at.toISOString(),
  };
}

export function toPublicCategoryResponse(category: MenuCategoryRecord): PublicCategoryResponse {
  return {
    id: category._id.toHexString(),
    name: category.name,
    description: category.description,
    sort_order: category.sort_order,
  };
}

export function toPublicMenuItemResponse(item: MenuItemRecord): PublicMenuItemResponse {
  return {
    id: item._id.toHexString(),
    category_id: item.category_id.toHexString(),
    name: item.name,
    description: item.description,
    base_price: item.base_price,
    image_url: item.image_url,
    is_available: item.is_available,
    sort_order: item.sort_order,
  };
}
