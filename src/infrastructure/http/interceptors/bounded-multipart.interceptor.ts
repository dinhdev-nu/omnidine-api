import { Injectable, mixin } from '@nestjs/common';
import type { CallHandler, ExecutionContext, NestInterceptor, Type } from '@nestjs/common';
import * as createBusboy from 'busboy';
import type { Request } from 'express';
import type {} from 'multer';
import { randomUUID } from 'node:crypto';
import { mkdir, open, unlink } from 'node:fs/promises';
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
  MULTIPART_BODY_LIMIT,
  MULTIPART_FILE_LIMIT,
} from '../multipart-byte-limit.transform';

export { MULTIPART_BODY_LIMIT, MULTIPART_FILE_LIMIT } from '../multipart-byte-limit.transform';

interface BufferedFile {
  fieldname: string;
  originalname: string;
  encoding: string;
  mimetype: string;
  size: number;
  chunks: Buffer[];
}

interface ParsedMultipart {
  fields: Record<string, string>;
  files: BufferedFile[];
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

async function parseMultipart(
  request: Request,
  storage: IUploadConfig,
  fieldName: string,
  maxFiles: number,
  scalarFields: ReadonlySet<string>,
): Promise<ParsedMultipart> {
  const contentType = request.headers['content-type'];
  if (!contentType || !/^multipart\/form-data(?:;|$)/i.test(contentType)) {
    throw invalidPayload();
  }
  const fileLimit = Math.min(storage.maxFileSize, MULTIPART_FILE_LIMIT);
  return new Promise<ParsedMultipart>((resolve, reject) => {
    let parser: ReturnType<typeof createBusboy>;
    try {
      parser = createBusboy({
        headers: request.headers,
        limits: {
          files: maxFiles,
          fields: scalarFields.size,
          // Busboy emits partsLimit when the threshold is reached, including a valid last part.
          parts: maxFiles + scalarFields.size + 1,
          // The data counter accepts an exact-limit file and rejects the next byte.
          fileSize: fileLimit + 1,
          fieldSize: MULTIPART_BODY_LIMIT,
        },
      });
    } catch {
      reject(invalidPayload());
      return;
    }
    const fields: Record<string, string> = {};
    const files: BufferedFile[] = [];
    const fileStreams = new Set<Readable>();
    let settled = false;
    const counter = new MultipartByteLimitTransform();
    const detach = (): void => {
      request.unpipe(counter);
      counter.unpipe(parser);
      request.off('aborted', onAborted);
      request.off('error', onRequestError);
    };
    const fail = (error: unknown): void => {
      if (settled) return;
      settled = true;
      detach();
      // Busboy may still be inside its synchronous file callback; destroy after that write returns.
      queueMicrotask(() => {
        for (const stream of fileStreams) stream.destroy();
        counter.destroy();
        parser.destroy();
      });
      files.length = 0;
      request.resume();
      reject(error instanceof ApiException ? error : invalidPayload());
    };
    const onAborted = (): void => fail(invalidPayload());
    const onRequestError = (): void => fail(invalidPayload());
    request.once('aborted', onAborted);
    request.once('error', onRequestError);
    counter.on('error', fail);
    parser.on('error', fail);
    parser.on('filesLimit', () => fail(invalidPayload()));
    parser.on('fieldsLimit', () => fail(invalidPayload()));
    parser.on('partsLimit', () => fail(invalidPayload()));
    parser.on('field', (name, value, info) => {
      if (
        settled ||
        info.nameTruncated ||
        info.valueTruncated ||
        !scalarFields.has(name) ||
        Object.hasOwn(fields, name) ||
        name === '__proto__' ||
        name === 'constructor' ||
        name === 'prototype'
      ) {
        fail(invalidPayload());
        return;
      }
      fields[name] = value;
    });
    parser.on('file', (name, stream, info) => {
      fileStreams.add(stream);
      stream.on('error', fail);
      stream.once('close', () => fileStreams.delete(stream));
      if (settled || name !== fieldName || !storage.allowedMimeTypes.includes(info.mimeType)) {
        fail(invalidPayload());
        return;
      }
      const file: BufferedFile = {
        fieldname: name,
        originalname: info.filename,
        encoding: info.encoding,
        mimetype: info.mimeType,
        size: 0,
        chunks: [],
      };
      files.push(file);
      stream.on('limit', () => fail(payloadTooLarge()));
      stream.on('data', (chunk: unknown) => {
        if (settled) return;
        if (!Buffer.isBuffer(chunk)) {
          fail(invalidPayload());
          return;
        }
        file.size += chunk.length;
        if (file.size > fileLimit) {
          fail(payloadTooLarge());
          return;
        }
        file.chunks.push(chunk);
      });
    });
    parser.once('close', () => {
      if (settled) return;
      settled = true;
      detach();
      resolve({ fields, files });
    });
    // Interceptors run after every guard; the original request is streamed once into its parser.
    request.pipe(counter).pipe(parser);
  });
}

async function removeTemporaryFiles(files: readonly string[]): Promise<void> {
  await Promise.all(
    files.map(async (file) => {
      try {
        await unlink(file);
      } catch (error: unknown) {
        if (
          typeof error !== 'object' ||
          error === null ||
          !('code' in error) ||
          error.code !== 'ENOENT'
        ) {
          throw error;
        }
      }
    }),
  );
}

export function BoundedMultipartInterceptor(
  fieldName: string,
  maxFiles = 1,
  multiple = false,
  scalarFields: readonly string[] = [],
): Type<NestInterceptor> {
  const allowedScalarFields = new Set(scalarFields);
  @Injectable()
  class MultipartInterceptor implements NestInterceptor {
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
        const request = context.switchToHttp().getRequest<Request>();
        const parsed = await parseMultipart(
          request,
          storage,
          fieldName,
          maxFiles,
          allowedScalarFields,
        );
        const temporaryFiles: string[] = [];
        try {
          const files: Express.Multer.File[] = [];
          if (parsed.files.length) await mkdir(storage.destination, { recursive: true });
          for (const file of parsed.files) {
            const filename = randomUUID();
            const path = join(storage.destination, filename);
            const buffer = Buffer.concat(file.chunks, file.size);
            file.chunks.length = 0;
            const handle = await open(path, 'wx', 0o600);
            temporaryFiles.push(path);
            try {
              await handle.writeFile(buffer);
            } finally {
              await handle.close();
            }
            files.push({
              fieldname: file.fieldname,
              originalname: file.originalname,
              encoding: file.encoding,
              mimetype: file.mimetype,
              size: file.size,
              destination: storage.destination,
              filename,
              path,
              buffer,
              stream: Readable.from(buffer),
            });
          }
          request.body = parsed.fields;
          if (multiple) request.files = files;
          else request.file = files[0];
          return await lastValueFrom(next.handle());
        } finally {
          try {
            await removeTemporaryFiles(temporaryFiles);
          } catch {
            this.logger.warn('Temporary upload cleanup failed', {
              correlationId: request.headers['x-correlation-id'],
            });
          }
        }
      });
    }
  }
  return mixin(MultipartInterceptor);
}
