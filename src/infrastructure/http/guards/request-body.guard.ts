import { Injectable } from '@nestjs/common';
import type { CanActivate, ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { ERROR_CODES } from '../constants/error-codes';
import { NO_BODY_KEY } from '../decorators/no-body.decorator';
import { RAW_RESPONSE_KEY } from '../decorators/raw-response.decorator';
import { ApiException } from '../exceptions/api.exception';

@Injectable()
export class RequestBodyGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const { method, headers } = context.switchToHttp().getRequest<Request>();
    if (
      method !== 'GET' &&
      method !== 'HEAD' &&
      !this.reflector.get(NO_BODY_KEY, context.getHandler())
    )
      return true;
    if (Number(headers['content-length']) > 0 || headers['transfer-encoding']) {
      if (this.reflector.get(RAW_RESPONSE_KEY, context.getClass())) return true;
      throw new ApiException(400, ERROR_CODES.VALIDATION, 'A request body is not allowed.', {
        reason: 'INVALID_PAYLOAD',
      });
    }
    return true;
  }
}
