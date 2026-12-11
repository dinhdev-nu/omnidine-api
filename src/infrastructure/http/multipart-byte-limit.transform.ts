import { Transform } from 'node:stream';
import type { TransformCallback } from 'node:stream';
import { ERROR_CODES } from './constants/error-codes';
import { ApiException } from './exceptions/api.exception';

export const MULTIPART_BODY_LIMIT = 6 * 1024 * 1024;
export const MULTIPART_FILE_LIMIT = 5 * 1024 * 1024;

export class MultipartByteLimitTransform extends Transform {
  private byteCount = 0;

  override _transform(
    chunk: unknown,
    _encoding: BufferEncoding,
    callback: TransformCallback,
  ): void {
    if (!Buffer.isBuffer(chunk)) {
      callback(
        new ApiException(400, ERROR_CODES.VALIDATION, 'Invalid multipart request.', {
          reason: 'INVALID_PAYLOAD',
        }),
      );
      return;
    }
    this.byteCount += chunk.length;
    if (this.byteCount > MULTIPART_BODY_LIMIT) {
      callback(
        new ApiException(413, ERROR_CODES.VALIDATION, 'The request payload is too large.', {
          reason: 'PAYLOAD_TOO_LARGE',
        }),
      );
      return;
    }
    callback(null, chunk);
  }
}
