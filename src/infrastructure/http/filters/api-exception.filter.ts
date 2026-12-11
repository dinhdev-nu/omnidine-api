import { Catch, HttpException } from '@nestjs/common';
import type { ArgumentsHost, ExceptionFilter } from '@nestjs/common';
import type { Response } from 'express';
import { AppLoggerService } from '../../logging/logger.service';
import { ERROR_CODES, isErrorCode } from '../constants/error-codes';
import type { ErrorCode } from '../constants/error-codes';
import { ApiException } from '../exceptions/api.exception';
import { ensureCorrelationId } from '../middleware/correlation-id.middleware';
import { requestPath } from '../types/http.types';
import type { ApiErrorDetails, ApiErrorResponse, HttpRequest } from '../types/http.types';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function errorStatus(error: unknown): number {
  if (error instanceof HttpException) return error.getStatus();
  if (isRecord(error)) {
    if (error.type === 'entity.too.large') return 413;
    // Normalize known body-parser input failures to the contract's invalid-payload response.
    // An arbitrary provider error's status field must never determine the HTTP status.
    switch (error.type) {
      case 'entity.parse.failed':
      case 'charset.unsupported':
      case 'encoding.unsupported':
      case 'request.aborted':
      case 'request.size.invalid':
        return 400;
    }
  }
  return 500;
}

function defaultError(status: number): {
  code: ErrorCode;
  message: string;
  reason?: string;
} {
  switch (status) {
    case 400:
      return {
        code: ERROR_CODES.VALIDATION,
        message: 'Invalid request payload.',
        reason: 'INVALID_PAYLOAD',
      };
    case 401:
      return {
        code: ERROR_CODES.UNAUTHORIZED,
        message: 'Authentication is required.',
        reason: 'UNAUTHORIZED',
      };
    case 403:
      return {
        code: ERROR_CODES.FORBIDDEN,
        message: 'Access is forbidden.',
        reason: 'FORBIDDEN',
      };
    case 404:
      return {
        code: ERROR_CODES.NOT_FOUND,
        message: 'Resource not found.',
        reason: 'NOT_FOUND',
      };
    case 409:
      return {
        code: ERROR_CODES.CONFLICT,
        message: 'The request conflicts with the current state.',
        reason: 'CONFLICT',
      };
    case 413:
      return {
        code: ERROR_CODES.VALIDATION,
        message: 'The request payload is too large.',
        reason: 'PAYLOAD_TOO_LARGE',
      };
    case 429:
      return {
        code: ERROR_CODES.RATE_LIMITED,
        message: 'Too many requests.',
        reason: 'RATE_LIMITED',
      };
    case 503:
      return {
        code: ERROR_CODES.INTERNAL,
        message: 'A required service is unavailable.',
        reason: 'DEPENDENCY_UNAVAILABLE',
      };
    default:
      return { code: ERROR_CODES.INTERNAL, message: 'Internal server error.' };
  }
}

function safeDetails(value: unknown): ApiErrorDetails | null {
  if (
    !isRecord(value) ||
    typeof value.reason !== 'string' ||
    !/^[A-Z][A-Z0-9_]{0,79}$/.test(value.reason)
  ) {
    return null;
  }
  const details: ApiErrorDetails = { reason: value.reason };
  if (
    typeof value.current_version === 'number' &&
    Number.isSafeInteger(value.current_version) &&
    value.current_version >= 0
  ) {
    details.current_version = value.current_version;
  }
  if (isRecord(value.field_errors)) {
    const entries = Object.entries(value.field_errors).filter(
      (entry): entry is [string, string[]] =>
        /^[A-Za-z0-9_.[\]-]{1,200}$/.test(entry[0]) &&
        Array.isArray(entry[1]) &&
        entry[1].every((message: unknown) => typeof message === 'string'),
    );
    details.field_errors = Object.fromEntries(
      entries.map(([field, messages]) => [field, messages.map((message) => message.slice(0, 255))]),
    );
  }
  return details;
}

@Catch()
export class ApiExceptionFilter implements ExceptionFilter<unknown> {
  constructor(private readonly logger: AppLoggerService) {}

  catch(error: unknown, host: ArgumentsHost): void {
    const http = host.switchToHttp();
    const request = http.getRequest<HttpRequest>();
    const response = http.getResponse<Response>();
    if (response.headersSent) return;

    const status = errorStatus(error);
    if (status === 429 && !response.hasHeader('Retry-After')) {
      response.setHeader(
        'Retry-After',
        error instanceof ApiException ? Math.max(1, Math.ceil(error.retryAfterSeconds ?? 60)) : 60,
      );
    }
    const fallback = defaultError(status);
    // Legacy exceptions remain usable without importing feature or common code.
    const publicError = error instanceof HttpException && isRecord(error) ? error : undefined;
    const legacyCode = publicError?.errorCode;
    const legacyDetails = safeDetails(publicError?.details);
    const errorCode = isErrorCode(legacyCode) ? legacyCode : fallback.code;
    const details = legacyDetails ?? (fallback.reason ? { reason: fallback.reason } : null);
    const envelope: ApiErrorResponse = {
      success: false,
      errorCode,
      message: error instanceof ApiException ? error.message.slice(0, 500) : fallback.message,
      details,
      path: requestPath(request),
      correlationId: ensureCorrelationId(request, response),
      timestamp: new Date().toISOString(),
    };
    const metadata = {
      correlationId: envelope.correlationId,
      method: request.method,
      path: envelope.path,
      statusCode: status,
      errorCode,
      durationMs: Math.max(
        0,
        Math.round(performance.now() - (request.requestStartedAt ?? performance.now())),
      ),
    };
    if (status >= 500) this.logger.error('HTTP request failed', metadata);
    else this.logger.warn('HTTP request rejected', metadata);
    response.status(status).json(envelope);
  }
}
