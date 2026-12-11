import { Global, Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { appConfig, clientConfig, corsConfig, logConfig } from './app.config';
import { authConfig, oauthConfig } from './auth.config';
import { AppConfigService } from './config.service';
import { databaseConfig } from './database.config';
import emailConfig from './email.config';
import { validate } from './env.validation';
import storageConfig from './storage.config';
import throttlingConfig from './throttling.config';

@Global()
@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: process.env.OMNIDINE_ENV_FILE ?? '.env',
      validate,
      load: [
        appConfig,
        authConfig,
        databaseConfig,
        emailConfig,
        storageConfig,
        throttlingConfig,
        corsConfig,
        logConfig,
        clientConfig,
        oauthConfig,
      ],
    }),
  ],
  providers: [AppConfigService],
  exports: [AppConfigService],
})
export class AppConfigModule {}
