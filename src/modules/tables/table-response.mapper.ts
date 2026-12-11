import type { OrderResponse } from 'src/modules/orders/mappers/order-response.mapper';
import type { OrderingResult } from 'src/modules/restaurants/domain/receiving-policy';
import type { PublicRestaurantResponse } from 'src/modules/restaurants/restaurant-response.mapper';
import type { TableRecord } from './persistence/table.schema';

export interface TableResponse {
  id: string;
  restaurant_id: string;
  table_number: string;
  name: string | null;
  capacity: number;
  notes: string | null;
  is_active: boolean;
  status: TableRecord['status'];
  active_order_id: string | null;
  qr_code: string;
  created_at: string;
  updated_at: string;
}

export interface TablePageResponse {
  data: TableResponse[];
  pagination: { page: number; limit: number; total: number; total_pages: number };
}

export interface ActiveOrderResponse {
  order: OrderResponse | null;
}

export interface PublicTableContextResponse {
  restaurant: PublicRestaurantResponse;
  table: { id: string; table_number: string; name: string | null };
  ordering: OrderingResult;
}

export function toTableResponse(table: TableRecord): TableResponse {
  return {
    id: table._id.toHexString(),
    restaurant_id: table.restaurant_id.toHexString(),
    table_number: table.table_number,
    name: table.name,
    capacity: table.capacity,
    notes: table.notes,
    is_active: table.is_active,
    status: table.status,
    active_order_id: table.active_order_id?.toHexString() ?? null,
    qr_code: table.qr_code,
    created_at: table.created_at.toISOString(),
    updated_at: table.updated_at.toISOString(),
  };
}

export function toPublicTableContext(
  table: TableRecord,
  restaurant: PublicRestaurantResponse,
  ordering: OrderingResult,
): PublicTableContextResponse {
  return {
    restaurant,
    table: { id: table._id.toHexString(), table_number: table.table_number, name: table.name },
    ordering,
  };
}
