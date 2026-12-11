import { registerAs } from '@nestjs/config';

export interface AuthConfiguration {
  accessSecret: string;
  refreshSecret: string;
  accessTtl: string;
  refreshTtl: string;
  issuer: string;
  otpHashSecret: string;
  publicAuthPrefix: string;
  cookieName: string;
  cookieSecure: boolean;
  cookieSameSite: 'lax' | 'strict' | 'none';
}

export interface OAuthConfiguration {
  googleClientId: string;
  googleClientSecret: string;
  googleRedirectUri: string;
}

export const authConfig = registerAs(
  'jwt',
  (): AuthConfiguration => ({
    accessSecret: process.env.JWT_ACCESS_SECRET ?? '',
    refreshSecret: process.env.JWT_REFRESH_SECRET ?? '',
    accessTtl: process.env.JWT_ACCESS_TTL ?? '15m',
    refreshTtl: process.env.JWT_REFRESH_TTL ?? '7d',
    issuer: process.env.JWT_ISSUER ?? 'omnidine',
    otpHashSecret: process.env.OTP_HASH_SECRET ?? '',
    publicAuthPrefix: process.env.PUBLIC_AUTH_PREFIX ?? '/auths',
    cookieName: 'omnidine_refresh_token',
    cookieSecure: process.env.COOKIE_SECURE === 'true',
    cookieSameSite:
      process.env.COOKIE_SAME_SITE === 'none'
        ? 'none'
        : process.env.COOKIE_SAME_SITE === 'strict'
          ? 'strict'
          : 'lax',
  }),
);

export const oauthConfig = registerAs(
  'oauth2',
  (): OAuthConfiguration => ({
    googleClientId: process.env.GOOGLE_CLIENT_ID ?? '',
    googleClientSecret: process.env.GOOGLE_CLIENT_SECRET ?? '',
    googleRedirectUri: process.env.GOOGLE_REDIRECT_URI ?? '',
  }),
);
