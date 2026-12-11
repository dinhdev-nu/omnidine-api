import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import type { CanActivate } from '@nestjs/common';
import { AppConfigService } from 'src/config/config.service';

@Injectable()
export class UploadEnabledGuard implements CanActivate {
  constructor(private readonly config: AppConfigService) {}

  canActivate(): boolean {
    if (!this.config.upload.enabled) {
      throw new ServiceUnavailableException('Image uploads are disabled');
    }
    return true;
  }
}
