import type { Request } from 'express';
import type { ErrorCode } from '../constants/error-codes';

export const CORRELATION_ID_HEADER = 'x-correlation-id';

export interface HttpRequest extends Request {
  correlationId?: string;
  requestStartedAt?: number;
  'x-correlation-id'?: string;
}

export interface ApiErrorDetails {
  reason: string;
  current_version?: number;
  field_errors?: Record<string, string[]>;
}

export interface ApiErrorResponse {
  success: false;
  errorCode: ErrorCode;
  message: string;
  details: ApiErrorDetails | null;
  path: string;
  correlationId: string;
  timestamp: string;
}

export interface ApiSuccessResponse<T> {
  success: true;
  statusCode: number;
  message: string;
  data: T;
  correlationId: string;
  timestamp: string;
}

export function requestPath(request: Pick<Request, 'originalUrl' | 'url'>): string {
  return (request.originalUrl || request.url || '/').split('?')[0].slice(0, 2048);
}

export function requestLogPath(request: Pick<Request, 'originalUrl' | 'url'>): string {
  // Guard/parser failures may be logged before a route template is available.
  return requestPath(request).replace(/(\/public\/tables\/)[^/]+/giu, '$1:qrCode');
}
