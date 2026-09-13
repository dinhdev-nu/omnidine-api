import type { AccessTokenPayload } from 'src/modules/auth/types/auth-contracts.types';
import type { RestaurantReadModel } from '../../schemas/restaurant.schema';
import type { StaffReadModel } from '../../staff/schemas/staff.schema';
import { toStaffPermissionsResponse } from '../../staff/mappers/staff-response.mapper';

export function toPosResponse(
  user: AccessTokenPayload,
  restaurant: RestaurantReadModel,
  staff: StaffReadModel | null,
  role: 'owner' | 'admin' | 'staff',
) {
  return {
    user: { id: user.sub.toString(), system_role: user.system_role },
    business_role: role,
    current_staff: staff
      ? {
          id: staff._id.toString(),
          employee_code: staff.employee_code,
          full_name: staff.full_name,
          phone: staff.phone,
          email: staff.email,
          position: staff.position,
          permissions: toStaffPermissionsResponse(staff.permissions),
        }
      : null,
    restaurant: {
      id: restaurant._id.toString(),
      name: restaurant.name,
      logo_url: restaurant.logo_url,
      slug: restaurant.slug,
      address: restaurant.address,
      phone: restaurant.phone,
      timezone: restaurant.timezone,
      currency: restaurant.currency,
      tax_rate: restaurant.tax_rate,
      service_charge_rate: restaurant.service_charge_rate,
      accepts_online_orders: restaurant.accepts_online_orders,
    },
  };
}

export type PosResponse = ReturnType<typeof toPosResponse>;
