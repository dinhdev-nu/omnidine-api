import {
  responseDate,
  nullableResponseDate,
} from 'src/common/utils/response.util';
import type { StaffLookup } from '../types/staff-cache.types';
import type { StaffPermissions } from '../schemas/staff.schema';
import type {
  StaffCreateResponseDto,
  StaffListItemResponseDto,
  StaffDetailWithoutPermissionsResponseDto,
  UpdatedStaffDetailResponseDto,
} from '../dto/staff.dto';

export type StaffListResponse = StaffListItemResponseDto;
export type StaffDetailResponse = StaffDetailWithoutPermissionsResponseDto & {
  permissions?: StaffPermissions;
};

export function toStaffPermissionsResponse(
  value: StaffPermissions,
): StaffPermissions {
  return {
    can_discount: value.can_discount,
    can_cancel_order: value.can_cancel_order,
    can_process_payment: value.can_process_payment,
    can_refund: value.can_refund,
    can_view_reports: value.can_view_reports,
    can_manage_tables: value.can_manage_tables,
    can_manage_menu: value.can_manage_menu,
  };
}

export function toStaffCreateResponse(
  value: StaffLookup,
): StaffCreateResponseDto {
  return {
    id: value._id.toString(),
    employee_code: value.employee_code,
    full_name: value.full_name,
    position: value.position,
    hire_date: responseDate(value.hire_date),
    status: value.status,
    user_id: value.user_id.toString(),
    created_at: responseDate(value.created_at),
  };
}

export function toStaffListResponse(value: StaffLookup): StaffListResponse {
  return {
    id: value._id.toString(),
    employee_code: value.employee_code,
    full_name: value.full_name,
    email: value.email,
    phone: value.phone,
    position: value.position,
    status: value.status,
    hire_date: responseDate(value.hire_date),
    avatar_url: value.avatar_url,
    user_id: value.user_id.toString(),
    created_at: responseDate(value.created_at),
  };
}

export function toUpdatedStaffResponse(
  value: StaffLookup,
): UpdatedStaffDetailResponseDto {
  return {
    id: value._id.toString(),
    employee_code: value.employee_code,
    full_name: value.full_name,
    phone: value.phone,
    email: value.email,
    position: value.position,
    hire_date: responseDate(value.hire_date),
    avatar_url: value.avatar_url,
    status: value.status,
    user_id: value.user_id.toString(),
    created_at: responseDate(value.created_at),
    updated_at: responseDate(value.updated_at),
    permissions: toStaffPermissionsResponse(value.permissions),
  };
}

export function toStaffDetailResponse(
  value: StaffLookup,
  includePermissions: boolean,
): StaffDetailResponse {
  return {
    id: value._id.toString(),
    restaurant_id: value.restaurant_id.toString(),
    user_id: value.user_id.toString(),
    employee_code: value.employee_code,
    full_name: value.full_name,
    phone: value.phone,
    email: value.email,
    position: value.position,
    hire_date: responseDate(value.hire_date),
    avatar_url: value.avatar_url,
    status: value.status,
    deleted_at: nullableResponseDate(value.deleted_at),
    created_at: responseDate(value.created_at),
    updated_at: responseDate(value.updated_at),
    ...(includePermissions
      ? { permissions: toStaffPermissionsResponse(value.permissions) }
      : {}),
  };
}
