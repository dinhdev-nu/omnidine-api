import {
  responseDate,
  nullableResponseDate,
} from 'src/common/utils/response.util';
import type { UserReadModel, UserPreferences } from '../schemas/user.schema';
import type { UserSessionReadModel } from '../schemas/user-session.schema';
import type {
  UserResponse,
  SessionResponse,
} from '../types/user-response.types';

export function toUserPreferencesResponse(
  value: UserPreferences,
): UserPreferences {
  return {
    language: value.language,
    theme: value.theme,
    notifications: {
      email: value.notifications.email,
      push: value.notifications.push,
      sms: value.notifications.sms,
    },
  };
}

export function toUserResponse(value: UserReadModel): UserResponse {
  return {
    id: value._id.toString(),
    email: value.email,
    phone: value.phone,
    full_name: value.full_name,
    avatar_url: value.avatar_url,
    date_of_birth: nullableResponseDate(value.date_of_birth),
    gender: value.gender,
    system_role: value.system_role,
    status: value.status,
    email_verified_at: nullableResponseDate(value.email_verified_at),
    phone_verified_at: nullableResponseDate(value.phone_verified_at),
    last_login_at: nullableResponseDate(value.last_login_at),
    two_factor_enabled: value.two_factor_enabled,
    preferences: toUserPreferencesResponse(value.preferences),
    created_at: responseDate(value.created_at),
    updated_at: responseDate(value.updated_at),
  };
}

export function toSessionResponse(
  value: UserSessionReadModel,
  currentTokenHash: string,
): SessionResponse {
  return {
    session_id: value._id.toString(),
    device_info: value.device_info
      ? {
          browser: value.device_info.browser,
          os: value.device_info.os,
          device: value.device_info.device,
          user_agent: value.device_info.user_agent,
        }
      : null,
    ip_address: value.ip_address,
    created_at: responseDate(value.created_at),
    expires_at: responseDate(value.expires_at),
    is_current: value.token_hash === currentTokenHash,
  };
}
