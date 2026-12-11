import { HttpException } from '@nestjs/common';
import type { ErrorCode } from '../constants/error-codes';
import type { ApiErrorDetails } from '../types/http.types';

export class ApiException extends HttpException {
  constructor(
    status: number,
    readonly errorCode: ErrorCode,
    message: string,
    readonly details: ApiErrorDetails | null = null,
  ) {
    super({ errorCode, message, details }, status);
  }
}
