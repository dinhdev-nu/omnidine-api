import { Global, Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { appConfig, corsConfig, logConfig } from './app.config';
import { authConfig } from './auth.config';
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
      envFilePath: process.env.NODE_ENV === 'test' ? '.env.test' : '.env',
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
      ],
    }),
  ],
  providers: [AppConfigService],
  exports: [AppConfigService],
})
export class AppConfigModule {}
