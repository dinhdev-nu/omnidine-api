import { Global, Module } from '@nestjs/common';
import { ApplicationLifecycleService } from '../http/application-lifecycle.service';
import { AppLoggerService } from './logger.service';

@Global()
@Module({
  providers: [AppLoggerService, ApplicationLifecycleService],
  exports: [AppLoggerService],
})
export class LoggingModule {}
