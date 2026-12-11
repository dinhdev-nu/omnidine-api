import { Injectable } from '@nestjs/common';
import type { CallHandler, ExecutionContext, NestInterceptor } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { catchError, throwError, timeout, TimeoutError } from 'rxjs';
import type { Observable } from 'rxjs';
import { ERROR_CODES } from '../constants/error-codes';
import { RAW_RESPONSE_KEY } from '../decorators/raw-response.decorator';
import { ApiException } from '../exceptions/api.exception';

export const REQUEST_TIMEOUT_MS = 10_000;

@Injectable()
export class RequestTimeoutInterceptor implements NestInterceptor {
  constructor(private readonly reflector: Reflector) {}

  intercept(context: ExecutionContext, next: CallHandler<unknown>): Observable<unknown> {
    if (
      this.reflector.getAllAndOverride<boolean>(RAW_RESPONSE_KEY, [
        context.getHandler(),
        context.getClass(),
      ])
    ) {
      return next.handle();
    }
    return next.handle().pipe(
      timeout(REQUEST_TIMEOUT_MS),
      catchError((error: unknown) => {
        if (error instanceof TimeoutError) {
          // HTTP timeout does not establish whether a database write committed.
          return throwError(
            () =>
              new ApiException(503, ERROR_CODES.INTERNAL, 'The request result is not available.', {
                reason: 'RESULT_UNKNOWN',
              }),
          );
        }
        return throwError(() => error);
      }),
    );
  }
}
