import { Injectable } from '@nestjs/common';
import type { OnApplicationShutdown, OnModuleInit } from '@nestjs/common';
import { AppConfigService } from 'src/config/config.service';
import { AppLoggerService } from 'src/infrastructure/logging/logger.service';

@Injectable()
export class ApplicationLifecycleService implements OnModuleInit, OnApplicationShutdown {
  private deadline: ReturnType<typeof setTimeout> | undefined;

  constructor(
    private readonly config: AppConfigService,
    private readonly logger: AppLoggerService,
  ) {}

  private readonly armDeadline = (): void => {
    if (this.deadline) return;
    this.deadline = setTimeout(() => {
      try {
        this.logger.error('Application shutdown deadline exceeded');
      } finally {
        process.exit(1);
      }
    }, this.config.app.shutdownTimeoutMs);
    this.deadline.unref();
  };

  private readonly onParentMessage = (message: unknown): void => {
    // Windows kill('SIGTERM') skips Node hooks; the local launcher uses its private IPC channel.
    if (message === 'omnidine.shutdown') process.emit('SIGTERM');
  };

  onModuleInit(): void {
    process.prependListener('SIGTERM', this.armDeadline);
    process.prependListener('SIGINT', this.armDeadline);
    if (process.connected) process.on('message', this.onParentMessage);
  }

  onApplicationShutdown(): void {
    process.removeListener('SIGTERM', this.armDeadline);
    process.removeListener('SIGINT', this.armDeadline);
    process.removeListener('message', this.onParentMessage);
    if (this.deadline) clearTimeout(this.deadline);
    this.logger.log('Application shutdown completed', { event: 'application.stopped' });
  }
}
