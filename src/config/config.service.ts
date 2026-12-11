import { Injectable } from '@nestjs/common';
import type { CorsOptions } from '@nestjs/common/interfaces/external/cors-options.interface';
import { ConfigService } from '@nestjs/config';
import type {
  AppConfiguration,
  ClientConfiguration,
  CorsConfiguration,
  LogConfiguration,
} from './app.config';
import type { AuthConfiguration, OAuthConfiguration } from './auth.config';
import type { DatabaseConfiguration } from './database.config';
import type { IMailConfig } from './email.config';
import type { IUploadConfig } from './storage.config';
import type { IThrottlerConfig } from './throttling.config';

@Injectable()
export class AppConfigService {
  constructor(private readonly config: ConfigService) {}
  get app(): AppConfiguration {
    return this.config.getOrThrow<AppConfiguration>('app');
  }
  get isProduction(): boolean {
    return this.app.nodeEnv === 'production';
  }
  get cors(): CorsConfiguration {
    return this.config.getOrThrow<CorsConfiguration>('cors');
  }
  get corsOptions(): CorsOptions {
    const cors = this.cors;
    return {
      origin: cors.origin.split(',').map((value) => value.trim()),
      methods: cors.methods.split(',').map((value) => value.trim()),
      allowedHeaders: cors.allowedHeaders.split(',').map((value) => value.trim()),
      credentials: cors.credentials === 'true',
    };
  }
  get jwt(): AuthConfiguration {
    return this.config.getOrThrow<AuthConfiguration>('jwt');
  }
  get log(): LogConfiguration {
    return this.config.getOrThrow<LogConfiguration>('log');
  }
  get database(): DatabaseConfiguration {
    return this.config.getOrThrow<DatabaseConfiguration>('database');
  }
  get mail(): IMailConfig {
    return this.config.getOrThrow<IMailConfig>('mail');
  }
  get upload(): IUploadConfig {
    return this.config.getOrThrow<IUploadConfig>('upload');
  }
  get throttler(): IThrottlerConfig {
    return this.config.getOrThrow<IThrottlerConfig>('throttler');
  }
  get client(): ClientConfiguration {
    return this.config.getOrThrow<ClientConfiguration>('client');
  }
  get oauth2(): OAuthConfiguration {
    return this.config.getOrThrow<OAuthConfiguration>('oauth2');
  }
}
