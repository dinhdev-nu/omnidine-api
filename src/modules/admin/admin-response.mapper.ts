import type { UserRecord } from 'src/modules/users/persistence/user.schema';
import { toUserResponse } from 'src/modules/users/user-response.mapper';
import type { UserResponse } from 'src/modules/users/user-response.mapper';

export interface AdminUserResponse extends UserResponse {
  status_reason: string | null;
  status_changed_at: string | null;
  status_changed_by_user_id: string | null;
}

export interface AdminUserPageResponse {
  data: AdminUserResponse[];
  pagination: { page: number; limit: number; total: number; total_pages: number };
}

export function toAdminUserResponse(user: UserRecord): AdminUserResponse {
  return {
    ...toUserResponse(user),
    status_reason: user.status_reason,
    status_changed_at: user.status_changed_at?.toISOString() ?? null,
    status_changed_by_user_id: user.status_changed_by_user_id?.toHexString() ?? null,
  };
}
