import { Injectable } from '@nestjs/common';
import type { CallHandler, ExecutionContext, NestInterceptor } from '@nestjs/common';
import * as createBusboy from 'busboy';
import type {} from 'multer';
import { randomUUID } from 'node:crypto';
import { mkdir, open, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { defer, lastValueFrom } from 'rxjs';
import type { Observable } from 'rxjs';
import { AppConfigService } from 'src/config/config.service';
import type { IUploadConfig } from 'src/config/storage.config';
import { AppLoggerService } from '../../logging/logger.service';
import { ERROR_CODES } from '../constants/error-codes';
import { ApiException } from '../exceptions/api.exception';
import {
  MultipartByteLimitTransform,
  MULTIPART_FILE_LIMIT,
} from '../multipart-byte-limit.transform';
import type { HttpRequest } from '../types/http.types';

interface BufferedFile extends createBusboy.FileInfo {
  buffer: Buffer;
}

function invalidPayload(): ApiException {
  return new ApiException(400, ERROR_CODES.VALIDATION, 'Invalid multipart request.', {
    reason: 'INVALID_PAYLOAD',
  });
}

function payloadTooLarge(): ApiException {
  return new ApiException(413, ERROR_CODES.VALIDATION, 'The request payload is too large.', {
    reason: 'PAYLOAD_TOO_LARGE',
  });
}

async function parseMultipart(request: HttpRequest, storage: IUploadConfig): Promise<BufferedFile> {
  const contentType = request.headers['content-type'];
  if (!contentType || !/^multipart\/form-data(?:;|$)/i.test(contentType)) {
    throw invalidPayload();
  }
  const fileLimit = Math.min(storage.maxFileSize, MULTIPART_FILE_LIMIT);
  return new Promise<BufferedFile>((resolve, reject) => {
    let parser: ReturnType<typeof createBusboy>;
    try {
      parser = createBusboy({
        headers: request.headers,
        limits: {
          files: 1,
          fields: 0,
          // Busboy emits partsLimit and file limit when reaching the threshold.
          parts: 2,
          fileSize: fileLimit + 1,
        },
      });
    } catch {
      reject(invalidPayload());
      return;
    }
    const chunks: Buffer[] = [];
    let fileInfo: createBusboy.FileInfo | undefined;
    let fileStream: Readable | undefined;
    let settled = false;
    const counter = new MultipartByteLimitTransform();
    const detach = (): void => {
      request.unpipe(counter);
      counter.unpipe(parser);
      request.off('aborted', invalid);
      request.off('error', invalid);
    };
    const fail = (error: unknown): void => {
      if (settled) return;
      settled = true;
      detach();
      // Busboy may still be inside its synchronous file callback; destroy after that write returns.
      queueMicrotask(() => {
        fileStream?.destroy();
        counter.destroy();
        parser.destroy();
      });
      chunks.length = 0;
      request.resume();
      reject(error instanceof ApiException ? error : invalidPayload());
    };
    const invalid = (): void => fail(invalidPayload());
    request.once('aborted', invalid);
    request.once('error', invalid);
    counter.on('error', fail);
    parser.on('error', fail);
    parser.on('filesLimit', invalid);
    parser.on('fieldsLimit', invalid);
    parser.on('partsLimit', invalid);
    parser.on('file', (name, stream, info) => {
      fileStream = stream;
      stream.on('error', fail);
      if (settled || name !== 'file' || !storage.allowedMimeTypes.includes(info.mimeType))
        return invalid();
      fileInfo = info;
      stream.on('limit', () => fail(payloadTooLarge()));
      stream.on('data', (chunk: unknown) => {
        if (settled) return;
        if (!Buffer.isBuffer(chunk)) return invalid();
        chunks.push(chunk);
      });
    });
    parser.once('close', () => {
      if (settled) return;
      settled = true;
      detach();
      if (!fileInfo || chunks.length === 0) return reject(invalidPayload());
      resolve({ ...fileInfo, buffer: Buffer.concat(chunks) });
    });
    // Interceptors run after every guard; the original request is streamed once into its parser.
    request.pipe(counter).pipe(parser);
  });
}

@Injectable()
export class BoundedMultipartInterceptor implements NestInterceptor {
  constructor(
    private readonly config: AppConfigService,
    private readonly logger: AppLoggerService,
  ) {}

  intercept(context: ExecutionContext, next: CallHandler<unknown>): Observable<unknown> {
    return defer(async () => {
      const storage = this.config.upload;
      if (!storage.enabled) {
        throw new ApiException(503, ERROR_CODES.INTERNAL, 'Image uploads are disabled.', {
          reason: 'DEPENDENCY_UNAVAILABLE',
        });
      }
      const request = context.switchToHttp().getRequest<HttpRequest>();
      const file = await parseMultipart(request, storage);
      await mkdir(storage.destination, { recursive: true });
      const filename = randomUUID();
      const path = join(storage.destination, filename);
      const handle = await open(path, 'wx', 0o600);
      try {
        try {
          await handle.writeFile(file.buffer);
        } finally {
          await handle.close();
        }
        request.file = {
          fieldname: 'file',
          originalname: file.filename,
          encoding: file.encoding,
          mimetype: file.mimeType,
          size: file.buffer.length,
          destination: storage.destination,
          filename,
          path,
          buffer: file.buffer,
          stream: Readable.from(file.buffer),
        };
        return await lastValueFrom(next.handle());
      } finally {
        await this.cleanup(path, request.correlationId);
      }
    });
  }

  private async cleanup(path: string, correlationId?: string): Promise<void> {
    try {
      await rm(path, { force: true });
    } catch {
      try {
        this.logger.warn('Temporary upload cleanup failed', { correlationId });
      } catch {
        // Cleanup logging must not mask an already committed assignment or handler error.
      }
    }
  }
}
