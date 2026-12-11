/** JWT claims use JSON values; convert sub to ObjectId at the database boundary. */
export interface AccessTokenPayload {
  sub: string;
  system_role: 'user' | 'admin';
  jti: string;
  iat: number;
  exp: number;
}

export interface RefreshTokenPayload extends AccessTokenPayload {
  version: number;
}

/** Stored JSON for session:* keys, independent of the Mongo session document. */
export interface CachedSession {
  user_id: string;
  system_role: AccessTokenPayload['system_role'];
  remember_me: boolean;
}

/** Also the payload stored briefly under rotate_result:* keys. */
export interface TokenPair {
  access_token: string;
  refresh_token: string;
}

export interface RefreshTokenResponse {
  access_token: string;
  refresh_token?: string;
  remember_me?: boolean;
}
