import { toUserResponse } from 'src/modules/users/user-response.mapper';
import type { UserResponse } from 'src/modules/users/user-response.mapper';
import type { AuthSessionResult } from './types/auth.types';
export interface AuthSessionResponse {
  access_token: string;
  token_type: 'Bearer';
  expires_in: number;
  session_expires_at: string;
  user: UserResponse;
}
export function toAuthSessionResponse(result: AuthSessionResult): AuthSessionResponse {
  return {
    access_token: result.accessToken,
    token_type: 'Bearer',
    expires_in: result.accessExpiresIn,
    session_expires_at: result.expiresAt.toISOString(),
    user: toUserResponse(result.user),
  };
}
