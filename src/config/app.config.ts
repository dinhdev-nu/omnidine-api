import { registerAs } from '@nestjs/config';

export interface AppConfiguration {
  nodeEnv: string;
  host: string;
  port: number;
  version: string;
  requestTimeoutMs: number;
  shutdownTimeoutMs: number;
  trustProxy: false | string[];
}

export interface CorsConfiguration {
  origin: string;
  methods: string;
  allowedHeaders: string;
  credentials: string;
}

export interface LogConfiguration {
  level: string;
  dir: string;
  fileName: string;
  maxSize: number;
  maxFiles: number;
}

export interface ClientConfiguration {
  clientUrl: string;
  bankId: number;
  accountNo: string;
  template: string;
}

export const appConfig = registerAs(
  'app',
  (): AppConfiguration => ({
    nodeEnv: process.env.NODE_ENV ?? 'development',
    host: process.env.HOST ?? '127.0.0.1',
    port: Number(process.env.PORT ?? 3000),
    version: process.env.APP_VERSION ?? '0.0.1',
    requestTimeoutMs: 10_000,
    shutdownTimeoutMs: Number(process.env.SHUTDOWN_TIMEOUT_MS ?? 10_000),
    trustProxy:
      !process.env.TRUST_PROXY || process.env.TRUST_PROXY === 'false'
        ? false
        : process.env.TRUST_PROXY.split(',').map((proxy) => proxy.trim()),
  }),
);

export const corsConfig = registerAs(
  'cors',
  (): CorsConfiguration => ({
    origin: process.env.CORS_ORIGIN ?? '',
    methods: process.env.CORS_METHODS ?? 'GET,HEAD,PUT,PATCH,POST,DELETE',
    allowedHeaders:
      process.env.CORS_ALLOWED_HEADERS ??
      'Content-Type,Authorization,X-Requested-With,X-Correlation-ID',
    credentials: process.env.CORS_CREDENTIALS ?? 'true',
  }),
);

export const logConfig = registerAs(
  'log',
  (): LogConfiguration => ({
    level: process.env.LOG_LEVEL ?? 'info',
    dir: process.env.LOG_DIR ?? '',
    fileName: process.env.LOG_FILE_NAME ?? 'app',
    maxSize: Number(process.env.LOG_MAX_SIZE_MB ?? 5),
    maxFiles: Number(process.env.LOG_MAX_FILES_DAYS ?? 7),
  }),
);

export const clientConfig = registerAs(
  'client',
  (): ClientConfiguration => ({
    clientUrl: process.env.CLIENT_URL ?? '',
    bankId: Number(process.env.PAYMENT_BANK_ID ?? 0),
    accountNo: process.env.PAYMENT_ACCOUNT_NUMBER ?? '',
    template: process.env.PAYMENT_TEMPLATE ?? '',
  }),
);
