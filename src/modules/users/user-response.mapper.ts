import type { UserRecord } from './persistence/user.schema';
export interface UserResponse {
  id: string;
  email: string;
  full_name: string;
  phone: string | null;
  system_role: UserRecord['system_role'];
  status: UserRecord['status'];
  email_verified_at: string | null;
  created_at: string;
  updated_at: string;
}
export function toUserResponse(user: UserRecord): UserResponse {
  return {
    id: user._id.toHexString(),
    email: user.email,
    full_name: user.full_name,
    phone: user.phone,
    system_role: user.system_role,
    status: user.status,
    email_verified_at: user.email_verified_at?.toISOString() ?? null,
    created_at: user.created_at.toISOString(),
    updated_at: user.updated_at.toISOString(),
  };
}
