import { Injectable } from '@nestjs/common';
import type { NestMiddleware } from '@nestjs/common';
import type { NextFunction, Response } from 'express';
import { randomUUID } from 'node:crypto';
import { CORRELATION_ID_HEADER } from '../types/http.types';
import type { HttpRequest } from '../types/http.types';

export { CORRELATION_ID_HEADER } from '../types/http.types';

export function isCorrelationId(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(value);
}

export function ensureCorrelationId(request: HttpRequest, response: Response): string {
  const existing = request.correlationId ?? request[CORRELATION_ID_HEADER];
  const clientId = request.headers[CORRELATION_ID_HEADER];
  const correlationId = isCorrelationId(existing)
    ? existing
    : isCorrelationId(clientId)
      ? clientId
      : randomUUID();
  request.correlationId = correlationId;
  request[CORRELATION_ID_HEADER] = correlationId;
  response.setHeader(CORRELATION_ID_HEADER, correlationId);
  return correlationId;
}

@Injectable()
export class CorrelationIdMiddleware implements NestMiddleware {
  use(request: HttpRequest, response: Response, next: NextFunction): void {
    request.requestStartedAt = performance.now();
    ensureCorrelationId(request, response);
    next();
  }
}
