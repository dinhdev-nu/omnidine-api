import { isIP } from 'node:net';
import { INBOX_SMTP_HOSTS } from './email.config';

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
  const httpUrl = (key: string, value: string, originOnly: boolean): void => {
    try {
      const url = new URL(value);
      if (
        !['http:', 'https:'].includes(url.protocol) ||
        url.username ||
        url.password ||
        url.hash ||
        url.search ||
        (originOnly && url.pathname !== '/')
      )
        errors.add(key);
    } catch {
      errors.add(key);
    }
  };
  const environment = choice('NODE_ENV', ['development', 'test', 'production'], 'development');
  text('HOST', '127.0.0.1');
  integer('PORT', 3000, 1, 65535);
  text('APP_VERSION', '0.0.1');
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
  {
    const value = text('JWT_ACCESS_TTL', '15m');
    const match = /^([1-9]\d*)(ms|s|m|h|d)$/u.exec(value);
    const unit = match?.[2];
    const multiplier =
      unit === 'ms'
        ? 1
        : unit === 's'
          ? 1000
          : unit === 'm'
            ? 60_000
            : unit === 'h'
              ? 3_600_000
              : 86_400_000;
    if (!match || Number(match[1]) * multiplier > 900_000 || Number(match[1]) * multiplier < 1000)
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
  for (const origin of text('CORS_ORIGIN').split(',')) httpUrl('CORS_ORIGIN', origin.trim(), true);
  text('CORS_METHODS', 'GET,HEAD,PUT,PATCH,POST,DELETE');
  text('CORS_ALLOWED_HEADERS', 'Content-Type,Authorization,X-Requested-With,X-Correlation-ID');
  httpUrl('CLIENT_URL', text('CLIENT_URL'), false);
  choice('LOG_LEVEL', ['error', 'warn', 'info', 'debug', 'verbose'], 'info');
  integer('LOG_MAX_SIZE_MB', 5, 1, 1024);
  integer('LOG_MAX_FILES_DAYS', 7, 1, 365);
  for (const [key, fallback, minimum] of [
    ['THROTTLE_TTL', 60_000, 1],
    ['THROTTLE_LIMIT', 1200, 1],
    ['THROTTLE_BLOCK_DURATION', 0, 0],
    ['THROTTLE_DEFAULT_TTL', 60_000, 1],
    ['THROTTLE_DEFAULT_LIMIT', 1200, 1],
    ['THROTTLE_DEFAULT_BLOCK_DURATION', 0, 0],
    ['THROTTLE_PRIVATE_MUTATION_TTL', 60_000, 1],
    ['THROTTLE_PRIVATE_MUTATION_LIMIT', 120, 1],
  ] as const)
    integer(key, fallback, minimum, 2_147_483_647);
  const transport = choice('EMAIL_TRANSPORT', ['inbox', 'sendgrid'], 'inbox');
  if (transport === 'inbox') {
    const host = text('SMTP_HOST', '127.0.0.1');
    if (!INBOX_SMTP_HOSTS.includes(host)) errors.add('SMTP_HOST');
    integer('SMTP_PORT', 1025, 1, 65535);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(text('EMAIL_FROM', 'no-reply@omnidine.test')))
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
    integer('UPLOAD_MAX_FILE_SIZE', 5 * 1024 * 1024, 1, 5 * 1024 * 1024);
    text('UPLOAD_ALLOWED_MIME_TYPES', 'image/jpeg,image/png,image/webp');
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
    'LOG_MAX_SIZE_MB',
    'LOG_MAX_FILES_DAYS',
    'THROTTLE_TTL',
    'THROTTLE_LIMIT',
    'THROTTLE_BLOCK_DURATION',
    'THROTTLE_DEFAULT_TTL',
    'THROTTLE_DEFAULT_LIMIT',
    'THROTTLE_DEFAULT_BLOCK_DURATION',
    'THROTTLE_PRIVATE_MUTATION_TTL',
    'THROTTLE_PRIVATE_MUTATION_LIMIT',
  ]) {
    if (values[key] !== undefined) normalized[key] = Number(values[key]);
  }
  return normalized;
}
