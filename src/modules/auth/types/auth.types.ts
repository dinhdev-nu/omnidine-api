import type { Request } from 'express';
import type { SystemRole } from 'src/modules/users/user.constants';
import type { UserRecord } from 'src/modules/users/persistence/user.schema';

export interface AuthActor {
  readonly userId: string;
  readonly sessionId: string;
  readonly systemRole: SystemRole;
}

export interface AuthRequest extends Request {
  actor?: AuthActor;
}

export interface AuthTokenClaims {
  sub: string;
  sid: string;
  type: 'access' | 'refresh';
  iat: number;
  exp: number;
  jti?: string;
}

export interface AuthSessionResult {
  accessToken: string;
  refreshToken: string;
  expiresAt: Date;
  accessExpiresIn: number;
  user: UserRecord;
}
