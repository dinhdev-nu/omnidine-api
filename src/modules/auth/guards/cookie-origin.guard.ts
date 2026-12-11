import { Injectable } from '@nestjs/common';
import type { CanActivate, ExecutionContext } from '@nestjs/common';
import type { Request } from 'express';
import { AppConfigService } from 'src/config/config.service';
import { ERROR_CODES } from 'src/infrastructure/http/constants/error-codes';
import { ApiException } from 'src/infrastructure/http/exceptions/api.exception';

@Injectable()
export class CookieOriginGuard implements CanActivate {
  constructor(private readonly config: AppConfigService) {}
  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<Request>();
    const origin = request.headers.origin;
    const contentType = request.headers['content-type']?.split(';')[0].trim().toLowerCase();
    if (
      typeof origin !== 'string' ||
      !this.config.cors.origin
        .split(',')
        .map((value) => value.trim())
        .includes(origin) ||
      request.headers['x-requested-with'] !== 'OmniDine' ||
      contentType !== 'application/json'
    ) {
      throw new ApiException(403, ERROR_CODES.FORBIDDEN, 'Request origin is not permitted.', {
        reason: 'ORIGIN_REJECTED',
      });
    }
    return true;
  }
}
