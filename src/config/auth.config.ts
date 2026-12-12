import { registerAs } from '@nestjs/config';

const MAX_ACCESS_TTL_MINUTES = 15;
export const DEFAULT_ACCESS_TTL = `${MAX_ACCESS_TTL_MINUTES}m`;
const MILLISECONDS_PER_UNIT: Record<string, number> = { ms: 1, s: 1000, m: 60_000 };

export function parseAccessTtlSeconds(value: string = DEFAULT_ACCESS_TTL): number {
  const match = /^([1-9]\d*)(ms|s|m)$/u.exec(value);
  const milliseconds = match && Number(match[1]) * MILLISECONDS_PER_UNIT[match[2]];
  if (!milliseconds || milliseconds < 1000 || milliseconds > MAX_ACCESS_TTL_MINUTES * 60_000)
    throw new Error('Invalid JWT_ACCESS_TTL');
  return Math.floor(milliseconds / 1000);
}

export interface AuthConfiguration {
  accessSecret: string;
  refreshSecret: string;
  accessTtlSeconds: number;
  issuer: string;
  otpHashSecret: string;
  publicAuthPrefix: string;
  cookieName: string;
  cookieSecure: boolean;
  cookieSameSite: 'lax' | 'strict' | 'none';
}

export const authConfig = registerAs(
  'jwt',
  (): AuthConfiguration => ({
    accessSecret: process.env.JWT_ACCESS_SECRET ?? '',
    refreshSecret: process.env.JWT_REFRESH_SECRET ?? '',
    accessTtlSeconds: parseAccessTtlSeconds(process.env.JWT_ACCESS_TTL),
    issuer: process.env.JWT_ISSUER ?? 'omnidine',
    otpHashSecret: process.env.OTP_HASH_SECRET ?? '',
    publicAuthPrefix: process.env.PUBLIC_AUTH_PREFIX ?? '/auths',
    cookieName: 'omnidine_refresh_token',
    cookieSecure:
      (process.env.COOKIE_SECURE ?? (process.env.NODE_ENV === 'production' ? 'true' : 'false')) ===
      'true',
    cookieSameSite:
      process.env.COOKIE_SAME_SITE === 'none'
        ? 'none'
        : process.env.COOKIE_SAME_SITE === 'strict'
          ? 'strict'
          : 'lax',
  }),
);
