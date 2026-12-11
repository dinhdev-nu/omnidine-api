import { Injectable } from '@nestjs/common';
import type { CallHandler, ExecutionContext, NestInterceptor } from '@nestjs/common';
import type { Response } from 'express';
import type { Observable } from 'rxjs';
import { AppLoggerService } from '../../logging/logger.service';
import { ensureCorrelationId } from '../middleware/correlation-id.middleware';
import { requestLogPath } from '../types/http.types';
import type { HttpRequest } from '../types/http.types';

@Injectable()
export class HttpLoggingInterceptor implements NestInterceptor {
  constructor(private readonly logger: AppLoggerService) {}

  intercept(context: ExecutionContext, next: CallHandler<unknown>): Observable<unknown> {
    const http = context.switchToHttp();
    const request = http.getRequest<HttpRequest>();
    const response = http.getResponse<Response>();
    const correlationId = ensureCorrelationId(request, response);
    const startedAt = request.requestStartedAt ?? performance.now();
    response.once('finish', () => {
      this.logger.log('HTTP request completed', {
        correlationId,
        method: request.method,
        path: requestLogPath(request),
        statusCode: response.statusCode,
        durationMs: Math.max(0, Math.round(performance.now() - startedAt)),
      });
    });
    return next.handle();
  }
}
