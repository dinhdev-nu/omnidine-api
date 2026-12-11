import type { JsonSerialized } from 'src/common/types/json-serialized.type';
import type { UserReadModel } from '../schemas/user.schema';
import type { UserSessionReadModel } from '../schemas/user-session.schema';

export type UserResponse = { id: string } & JsonSerialized<
  Pick<
    UserReadModel,
    | 'email'
    | 'phone'
    | 'full_name'
    | 'avatar_url'
    | 'date_of_birth'
    | 'gender'
    | 'system_role'
    | 'status'
    | 'email_verified_at'
    | 'phone_verified_at'
    | 'last_login_at'
    | 'two_factor_enabled'
    | 'preferences'
    | 'created_at'
    | 'updated_at'
  >
>;
export type SessionResponse = {
  session_id: string;
  is_current: boolean;
} & JsonSerialized<
  Pick<
    UserSessionReadModel,
    'device_info' | 'ip_address' | 'created_at' | 'expires_at'
  >
>;
