import { Injectable } from '@nestjs/common';
import type { CanActivate, ExecutionContext } from '@nestjs/common';
import type { Request } from 'express';
import { ERROR_CODES } from '../constants/error-codes';
import { ApiException } from '../exceptions/api.exception';

@Injectable()
export class NoQueryGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<Request>();
    if (Object.keys(request.query).length > 0) {
      throw new ApiException(400, ERROR_CODES.VALIDATION, 'Query parameters are not allowed.', {
        reason: 'INVALID_PAYLOAD',
      });
    }
    return true;
  }
}
