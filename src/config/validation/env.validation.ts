import { plainToInstance } from 'class-transformer';
import {
  IsEmail,
  IsEnum,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Max,
  Min,
  ValidateIf,
  validateSync,
} from 'class-validator';
import {
  DEFAULT_EMAIL_FROM,
  DEFAULT_INBOX_HOST,
  DEFAULT_INBOX_PORT,
  EmailTransportKind,
  INBOX_SMTP_HOSTS,
} from '../configs/mail.config';
import {
  DEFAULT_UPLOAD_MAX_FILE_SIZE,
  DEFAULT_UPLOAD_MIME_TYPES,
} from '../configs/upload.config';

export enum Environment {
  DEVELOPMENT = 'development',
  PRODUCTION = 'production',
  TEST = 'test',
  PROVISION = 'provision',
}

export enum LogLevel {
  ERROR = 'error',
  WARN = 'warn',
  INFO = 'info',
  DEBUG = 'debug',
  VERBOSE = 'verbose',
}

export class EnvironmentVariables {
  @IsEnum(Environment)
  NODE_ENV: Environment;

  @IsString()
  HOST: string;

  @IsInt()
  @Min(1)
  @Max(65535)
  PORT: number;

  @IsInt()
  @Min(1)
  THROTTLE_TTL: number;

  @IsInt()
  @Min(1)
  THROTTLE_LIMIT: number;

  @IsInt()
  @Min(0)
  THROTTLE_BLOCK_DURATION: number;

  @IsInt()
  @Min(1)
  THROTTLE_DEFAULT_TTL: number;

  @IsInt()
  @Min(1)
  THROTTLE_DEFAULT_LIMIT: number;

  @IsInt()
  @Min(0)
  THROTTLE_DEFAULT_BLOCK_DURATION: number;

  @IsString()
  CORS_ORIGIN: string;

  @IsString()
  CORS_METHODS: string;

  @IsString()
  CORS_ALLOWED_HEADERS: string;

  @IsString()
  CORS_CREDENTIALS: string;

  @IsString()
  JWT_ACCESS_SECRET: string;

  @IsString()
  JWT_ACCESS_TTL: string;

  @IsString()
  JWT_REFRESH_SECRET: string;

  @IsString()
  JWT_REFRESH_TTL: string;

  @IsEnum(LogLevel)
  LOG_LEVEL: LogLevel;

  @IsString()
  LOG_DIR: string;

  @IsString()
  LOG_FILE_NAME: string;

  @IsInt()
  LOG_MAX_SIZE_MB: number;

  @IsInt()
  @Min(1)
  LOG_MAX_FILES_DAYS: number;

  @IsString()
  REDIS_HOST: string;

  @IsInt()
  @Min(1)
  @Max(65535)
  REDIS_PORT: number;

  @IsInt()
  @Min(0)
  REDIS_DB: number;

  @IsString()
  MONGO_URI: string;

  @IsEnum(EmailTransportKind)
  EMAIL_TRANSPORT: EmailTransportKind = EmailTransportKind.INBOX;

  @ValidateIf(
    (env: EnvironmentVariables) =>
      env.EMAIL_TRANSPORT === EmailTransportKind.INBOX,
  )
  @IsEmail()
  EMAIL_FROM: string = DEFAULT_EMAIL_FROM;

  @IsOptional()
  @IsString()
  SMTP_SERVICE?: string;

  @ValidateIf(
    (env: EnvironmentVariables) =>
      env.EMAIL_TRANSPORT === EmailTransportKind.INBOX,
  )
  @IsString()
  @IsIn(INBOX_SMTP_HOSTS)
  SMTP_HOST: string = DEFAULT_INBOX_HOST;

  @ValidateIf(
    (env: EnvironmentVariables) =>
      env.EMAIL_TRANSPORT === EmailTransportKind.INBOX,
  )
  @IsInt()
  @Min(1)
  @Max(65535)
  SMTP_PORT: number = DEFAULT_INBOX_PORT;

  @IsOptional()
  @IsString()
  SMTP_USER?: string;

  @IsOptional()
  @IsString()
  SMTP_PASSWORD?: string;

  @ValidateIf(
    (env: EnvironmentVariables) =>
      env.EMAIL_TRANSPORT === EmailTransportKind.SENDGRID,
  )
  @IsEmail()
  SENDGRID_SENDER?: string;

  @ValidateIf(
    (env: EnvironmentVariables) =>
      env.EMAIL_TRANSPORT === EmailTransportKind.SENDGRID,
  )
  @IsString()
  @IsNotEmpty()
  SENDGRID_API_KEY?: string;

  @IsOptional()
  @IsString()
  GOOGLE_CLIENT_ID?: string;

  @IsOptional()
  @IsString()
  GOOGLE_CLIENT_SECRET?: string;

  @IsOptional()
  @IsString()
  GOOGLE_REDIRECT_URI?: string;

  @IsIn(['true', 'false'])
  UPLOAD_ENABLED: string = 'false';

  @ValidateIf((env: EnvironmentVariables) => env.UPLOAD_ENABLED === 'true')
  @IsString()
  @IsNotEmpty()
  UPLOAD_DESTINATION?: string;

  @ValidateIf((env: EnvironmentVariables) => env.UPLOAD_ENABLED === 'true')
  @IsInt()
  @Min(1)
  @Max(DEFAULT_UPLOAD_MAX_FILE_SIZE)
  UPLOAD_MAX_FILE_SIZE: number = DEFAULT_UPLOAD_MAX_FILE_SIZE;

  @ValidateIf((env: EnvironmentVariables) => env.UPLOAD_ENABLED === 'true')
  @IsString()
  @IsNotEmpty()
  UPLOAD_ALLOWED_MIME_TYPES: string = DEFAULT_UPLOAD_MIME_TYPES;

  @ValidateIf((env: EnvironmentVariables) => env.UPLOAD_ENABLED === 'true')
  @IsString()
  @IsNotEmpty()
  CLOUDINARY_CLOUD_NAME?: string;

  @ValidateIf((env: EnvironmentVariables) => env.UPLOAD_ENABLED === 'true')
  @IsString()
  @IsNotEmpty()
  CLOUDINARY_API_KEY?: string;

  @ValidateIf((env: EnvironmentVariables) => env.UPLOAD_ENABLED === 'true')
  @IsString()
  @IsNotEmpty()
  CLOUDINARY_API_SECRET?: string;

  @IsString()
  CLIENT_URL: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(999999)
  PAYMENT_BANK_ID?: number;

  @IsOptional()
  @IsString()
  PAYMENT_ACCOUNT_NUMBER?: string;

  @IsOptional()
  @IsString()
  PAYMENT_TEMPLATE?: string;
}

export function validate(config: Record<string, unknown>) {
  const validatedConfig = plainToInstance(
    EnvironmentVariables,
    config, // Convert plain object to class instance
    { enableImplicitConversion: true }, // Convert Types
  );
  const errors = validateSync(validatedConfig, {
    skipMissingProperties: false,
    validationError: { target: false, value: false },
  });
  if (errors.length > 0) {
    const messages = errors.map(
      (error) =>
        `${error.property}: ${Object.values(error.constraints ?? {}).join(', ')}`,
    );
    throw new Error(`Config validation error: ${messages.join('\n')}`);
  }

  return validatedConfig;
}
