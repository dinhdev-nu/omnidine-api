import { ObjectUtil } from 'src/common/utils/object.util';
import type { PublicRestaurantResponse } from '../../types/restaurant-read.types';
import type { PublicMenuResponse } from '../types/menu-response.types';
import {
  responseId,
  responseDate,
  nullableResponseDate,
} from 'src/common/utils/response.util';
import type { MenuCategoryReadModel } from '../schemas/menu-category.schema';
import type {
  MenuItemReadModel,
  MenuItemImage,
} from '../schemas/menu-item.schema';
import type { PublicMenuSearchItem } from '../repositories/menu-item.repository';
import type {
  MenuCategoryResponse,
  MenuItemResponse,
  PublicMenuSearchItemResponse,
} from '../types/menu-response.types';

export function toMenuImageResponse(image: MenuItemImage): MenuItemImage {
  return { url: image.url, alt: image.alt };
}

export function toMenuCategoryResponse(
  value: MenuCategoryReadModel,
): MenuCategoryResponse {
  return {
    id: responseId(value._id),
    restaurant_id: responseId(value.restaurant_id),
    name: value.name,
    description: value.description,
    image_url: value.image_url,
    sort_order: value.sort_order,
    is_active: value.is_active,
    created_at: responseDate(value.created_at),
    updated_at: responseDate(value.updated_at),
  };
}

export function toMenuItemResponse(value: MenuItemReadModel): MenuItemResponse {
  return {
    id: responseId(value._id),
    restaurant_id: responseId(value.restaurant_id),
    category_id: value.category_id?.toString() ?? null,
    name: value.name,
    description: value.description,
    base_price: value.base_price,
    images: value.images.map(toMenuImageResponse),
    is_available: value.is_available,
    is_featured: value.is_featured,
    sort_order: value.sort_order,
    deleted_at: nullableResponseDate(value.deleted_at),
    created_at: responseDate(value.created_at),
    updated_at: responseDate(value.updated_at),
  };
}

export function toPublicMenuSearchItemResponse(
  item: PublicMenuSearchItem,
): PublicMenuSearchItemResponse {
  return {
    id: responseId(item._id),
    name: item.name,
    description: item.description,
    base_price: item.base_price,
    is_featured: item.is_featured,
    images: item.images.map(toMenuImageResponse),
    category: { id: responseId(item.category._id), name: item.category.name },
    score: item.score,
  };
}

export function toPublicMenuResponse(
  restaurant: PublicRestaurantResponse,
  categories: MenuCategoryReadModel[],
  items: MenuItemReadModel[],
): PublicMenuResponse {
  return {
    restaurant: ObjectUtil.omit(restaurant, ['created_at', 'updated_at']),
    categories: categories.map((category) => ({
      ...ObjectUtil.pick(toMenuCategoryResponse(category), [
        'name',
        'description',
        'image_url',
        'is_active',
      ]),
      items: items
        .filter(
          (item) => item.category_id?.toString() === category._id.toString(),
        )
        .map((item) =>
          ObjectUtil.pick(toMenuItemResponse(item), [
            'id',
            'name',
            'description',
            'base_price',
            'images',
            'is_featured',
            'sort_order',
            'created_at',
            'updated_at',
          ]),
        ),
    })),
  };
}
