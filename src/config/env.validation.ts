import { isIP } from 'node:net';
import { DEFAULT_ACCESS_TTL, parseAccessTtlSeconds } from './auth.config';
import {
  DEFAULT_EMAIL_FROM,
  DEFAULT_INBOX_HOST,
  DEFAULT_INBOX_PORT,
  INBOX_SMTP_HOSTS,
} from './email.config';
import { DEFAULT_UPLOAD_MAX_FILE_SIZE, DEFAULT_UPLOAD_MIME_TYPES } from './storage.config';

export function validate(input: Record<string, unknown>): Record<string, string | number> {
  const values: Record<string, string> = {};
  const errors = new Set<string>();
  for (const [key, value] of Object.entries(input)) {
    if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean')
      values[key] = String(value);
  }
  const text = (key: string, fallback?: string): string => {
    const value = values[key] ?? fallback ?? '';
    if (!value.trim()) errors.add(key);
    values[key] = value;
    return value;
  };
  const choice = (key: string, allowed: readonly string[], fallback?: string): string => {
    const value = text(key, fallback);
    if (!allowed.includes(value)) errors.add(key);
    return value;
  };
  const integer = (key: string, fallback: number, min: number, max: number): void => {
    const value = text(key, String(fallback));
    const number = Number(value);
    if (!/^\d+$/u.test(value) || !Number.isSafeInteger(number) || number < min || number > max)
      errors.add(key);
  };
  const checkOrigin = (value: string): void => {
    try {
      const url = new URL(value);
      if (
        !['http:', 'https:'].includes(url.protocol) ||
        url.username ||
        url.password ||
        url.hash ||
        url.search ||
        url.pathname !== '/'
      )
        errors.add('CORS_ORIGIN');
    } catch {
      errors.add('CORS_ORIGIN');
    }
  };
  const environment = choice('NODE_ENV', ['development', 'test', 'production'], 'development');
  text('HOST', '127.0.0.1');
  integer('PORT', 3000, 1, 65535);
  integer('SHUTDOWN_TIMEOUT_MS', 10_000, 100, 60_000);
  const proxy = values.TRUST_PROXY ?? 'false';
  values.TRUST_PROXY = proxy;
  if (proxy !== 'false') {
    for (const entry of proxy.split(',')) {
      const [address, prefix, extra] = entry.trim().split('/');
      const family = isIP(address ?? '');
      if (
        !family ||
        extra !== undefined ||
        (prefix !== undefined &&
          (!/^\d+$/u.test(prefix) || Number(prefix) > (family === 4 ? 32 : 128)))
      )
        errors.add('TRUST_PROXY');
    }
  }
  const uri = text('MONGO_URI');
  if (
    !/^mongodb(?:\+srv)?:\/\/\S+$/u.test(uri) ||
    (!uri.startsWith('mongodb+srv://') && !/[?&]replicaSet=[^&]+/u.test(uri))
  )
    errors.add('MONGO_URI');
  text('REDIS_HOST', '127.0.0.1');
  integer('REDIS_PORT', 6379, 1, 65535);
  integer('REDIS_DB', 0, 0, 255);
  text('JWT_ACCESS_SECRET');
  text('JWT_REFRESH_SECRET');
  text('OTP_HASH_SECRET');
  text('JWT_ISSUER', 'omnidine');
  try {
    parseAccessTtlSeconds(text('JWT_ACCESS_TTL', DEFAULT_ACCESS_TTL));
  } catch {
    errors.add('JWT_ACCESS_TTL');
  }
  const authPrefix = text('PUBLIC_AUTH_PREFIX', '/auths');
  if (!/^\/(?:[a-zA-Z0-9_-]+\/)*auths$/u.test(authPrefix)) errors.add('PUBLIC_AUTH_PREFIX');
  const secure = choice(
    'COOKIE_SECURE',
    ['true', 'false'],
    environment === 'production' ? 'true' : 'false',
  );
  const sameSite = choice('COOKIE_SAME_SITE', ['lax', 'strict', 'none'], 'lax');
  if (environment === 'production' && secure !== 'true') errors.add('COOKIE_SECURE');
  if (sameSite === 'none' && secure !== 'true') errors.add('COOKIE_SECURE');
  choice('CORS_CREDENTIALS', ['true', 'false'], 'true');
  for (const origin of text('CORS_ORIGIN').split(',')) checkOrigin(origin.trim());
  text('CORS_METHODS', 'GET,HEAD,PUT,PATCH,POST,DELETE');
  text('CORS_ALLOWED_HEADERS', 'Content-Type,Authorization,X-Requested-With,X-Correlation-ID');
  choice('LOG_LEVEL', ['error', 'warn', 'info', 'debug', 'verbose'], 'info');
  for (const [key, fallback, minimum] of [
    ['THROTTLE_TTL', 60_000, 1],
    ['THROTTLE_LIMIT', 1200, 1],
    ['THROTTLE_BLOCK_DURATION', 0, 0],
    ['THROTTLE_DEFAULT_TTL', 60_000, 1],
    ['THROTTLE_DEFAULT_LIMIT', 1200, 1],
    ['THROTTLE_DEFAULT_BLOCK_DURATION', 0, 0],
    ['THROTTLE_PUBLIC_ORDER_TTL', 60_000, 1],
    ['THROTTLE_PUBLIC_ORDER_LIMIT', 120, 1],
    ['THROTTLE_PRIVATE_MUTATION_TTL', 60_000, 1],
    ['THROTTLE_PRIVATE_MUTATION_LIMIT', 120, 1],
  ] as const)
    integer(key, fallback, minimum, 2_147_483_647);
  const transport = choice('EMAIL_TRANSPORT', ['inbox', 'sendgrid'], 'inbox');
  if (transport === 'inbox') {
    const host = text('SMTP_HOST', DEFAULT_INBOX_HOST);
    if (!INBOX_SMTP_HOSTS.includes(host)) errors.add('SMTP_HOST');
    integer('SMTP_PORT', DEFAULT_INBOX_PORT, 1, 65535);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(text('EMAIL_FROM', DEFAULT_EMAIL_FROM)))
      errors.add('EMAIL_FROM');
  } else if (transport === 'sendgrid') {
    text('SENDGRID_API_KEY');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(text('SENDGRID_SENDER'))) errors.add('SENDGRID_SENDER');
  }
  if (choice('UPLOAD_ENABLED', ['true', 'false'], 'false') === 'true') {
    for (const key of [
      'UPLOAD_DESTINATION',
      'CLOUDINARY_CLOUD_NAME',
      'CLOUDINARY_API_KEY',
      'CLOUDINARY_API_SECRET',
    ])
      text(key);
    integer('UPLOAD_MAX_FILE_SIZE', DEFAULT_UPLOAD_MAX_FILE_SIZE, 1, DEFAULT_UPLOAD_MAX_FILE_SIZE);
    text('UPLOAD_ALLOWED_MIME_TYPES', DEFAULT_UPLOAD_MIME_TYPES);
  }
  if (errors.size > 0) throw new Error(`Config validation error: ${[...errors].join(', ')}`);
  const normalized: Record<string, string | number> = { ...values };
  for (const key of [
    'PORT',
    'SHUTDOWN_TIMEOUT_MS',
    'REDIS_PORT',
    'REDIS_DB',
    'SMTP_PORT',
    'UPLOAD_MAX_FILE_SIZE',
    'THROTTLE_TTL',
    'THROTTLE_LIMIT',
    'THROTTLE_BLOCK_DURATION',
    'THROTTLE_DEFAULT_TTL',
    'THROTTLE_DEFAULT_LIMIT',
    'THROTTLE_DEFAULT_BLOCK_DURATION',
    'THROTTLE_PUBLIC_ORDER_TTL',
    'THROTTLE_PUBLIC_ORDER_LIMIT',
    'THROTTLE_PRIVATE_MUTATION_TTL',
    'THROTTLE_PRIVATE_MUTATION_LIMIT',
  ]) {
    if (values[key] !== undefined) normalized[key] = Number(values[key]);
  }
  return normalized;
}
