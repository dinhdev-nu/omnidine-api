import { ObjectUtil } from 'src/common/utils/object.util';
import { toPublicRestaurantResponse } from '../../mappers/restaurant-response.mapper';
import type { RestaurantLookup } from '../../types/restaurant-read.types';
import type { PublicTableScanResponseDto } from '../dto/table.dto';
import type { TableStatus } from '../schemas/table.schema';
import { responseDate } from 'src/common/utils/response.util';
import type { TableLookup } from '../types/table-cache.types';
import type {
  TablePersistedResponseDto,
  TableListItemResponseDto,
  TableDetailOwnerResponseDto,
  TableDetailStaffResponseDto,
  UpdateTableStatusTableResponseDto,
  ToggleTableActiveResponseDto,
  RegenerateTableQrResponseDto,
} from '../dto/table.dto';

export function toTableResponse(value: TableLookup): TablePersistedResponseDto {
  return {
    id: value._id.toString(),
    restaurant_id: value.restaurant_id.toString(),
    table_number: value.table_number,
    name: value.name,
    capacity: value.capacity,
    status: value.status,
    qr_code: value.qr_code,
    notes: value.notes,
    is_active: value.is_active,
    created_at: responseDate(value.created_at),
    updated_at: responseDate(value.updated_at),
  };
}

export function toTableListResponse(
  value: TableLookup,
  privileged: boolean,
): TableListItemResponseDto {
  return {
    id: value._id.toString(),
    table_number: value.table_number,
    name: value.name,
    capacity: value.capacity,
    status: value.status,
    is_active: value.is_active,
    has_qr: Boolean(value.qr_code),
    ...(privileged ? { notes: value.notes } : {}),
  };
}

export function toTableDetailResponse(
  value: TableLookup,
  privileged: boolean,
): TableDetailOwnerResponseDto | TableDetailStaffResponseDto {
  const common = {
    id: value._id.toString(),
    restaurant_id: value.restaurant_id.toString(),
    table_number: value.table_number,
    name: value.name,
    capacity: value.capacity,
    status: value.status,
    is_active: value.is_active,
    created_at: responseDate(value.created_at),
    updated_at: responseDate(value.updated_at),
  };
  return privileged
    ? { ...common, qr_code: value.qr_code, notes: value.notes }
    : { ...common, has_qr: Boolean(value.qr_code) };
}

export function toTableStatusResponse(
  value: TableLookup,
): UpdateTableStatusTableResponseDto {
  return {
    id: value._id.toString(),
    restaurant_id: value.restaurant_id.toString(),
    table_number: value.table_number,
    status: value.status,
    updated_at: responseDate(value.updated_at),
  };
}

export function toTableActiveResponse(
  value: TableLookup,
): ToggleTableActiveResponseDto {
  return {
    id: value._id.toString(),
    restaurant_id: value.restaurant_id.toString(),
    table_number: value.table_number,
    is_active: value.is_active,
    updated_at: responseDate(value.updated_at),
  };
}

export function toTableQrResponse(
  value: TableLookup,
  qrCode: string,
): RegenerateTableQrResponseDto {
  return {
    table_id: value._id.toString(),
    qr_code: qrCode,
    updated_at: responseDate(value.updated_at),
  };
}

export function toPublicTableResponse(
  table: {
    table_id: string;
    table_number: string;
    name: string | null;
    capacity: number;
    status: TableStatus;
  },
  restaurant: RestaurantLookup,
): PublicTableScanResponseDto {
  return {
    table_id: table.table_id,
    table_number: table.table_number,
    name: table.name,
    capacity: table.capacity,
    status: table.status,
    restaurant: ObjectUtil.omit(toPublicRestaurantResponse(restaurant), [
      'created_at',
      'updated_at',
    ]),
    menu_url: '/public/restaurants/' + restaurant.slug + '/menu',
  };
}
