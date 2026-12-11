import {
  Controller,
  HttpCode,
  Injectable,
  Post,
  UseGuards,
  UseInterceptors,
  UploadedFile,
  UploadedFiles,
  Body,
  ForbiddenException,
} from '@nestjs/common';
import type { CanActivate, ExecutionContext } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { APP_FILTER, APP_INTERCEPTOR } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import type { Request } from 'express';
import type {} from 'multer';
import { mkdtemp, mkdir, readFile, readdir, rm } from 'node:fs/promises';
import { request as httpRequest } from 'node:http';
import { homedir } from 'node:os';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { AppConfigService } from 'src/config/config.service';
import { ApiExceptionFilter } from 'src/infrastructure/http/filters/api-exception.filter';
import {
  BoundedMultipartInterceptor,
  MULTIPART_BODY_LIMIT,
  MULTIPART_FILE_LIMIT,
} from 'src/infrastructure/http/interceptors/bounded-multipart.interceptor';
import { ResponseEnvelopeInterceptor } from 'src/infrastructure/http/interceptors/response-envelope.interceptor';
import { CorrelationIdMiddleware } from 'src/infrastructure/http/middleware/correlation-id.middleware';
import { AppLoggerService } from 'src/infrastructure/logging/logger.service';

const BOUNDARY = 'omnidine-foundation-multipart';
let guardEntered: (() => void) | undefined;
let guardRelease: Promise<void> | undefined;
let guardFlowing: boolean | null = null;
let guardTransferEncoding: unknown;
let guardContentLength: unknown;
const service = jest.fn();

@Injectable()
class AsyncUploadGuard implements CanActivate {
  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<Request>();
    guardFlowing = request.readableFlowing;
    guardTransferEncoding = request.headers['transfer-encoding'];
    guardContentLength = request.headers['content-length'];
    if (request.headers['x-deny-upload'] === 'true') throw new ForbiddenException();
    guardEntered?.();
    if (guardRelease) await guardRelease;
    return true;
  }
}

@Controller('multipart')
@UseGuards(AsyncUploadGuard)
class MultipartController {
  @Post('single')
  @HttpCode(200)
  @UseInterceptors(BoundedMultipartInterceptor('file', 1, false, ['description']))
  async single(
    @UploadedFile() file: Express.Multer.File,
    @Body('description') description: unknown,
  ) {
    const contents = await readFile(file.path);
    service(file.path);
    return { size: file.size, bytes: contents.length, description };
  }

  @Post('multiple')
  @HttpCode(200)
  @UseInterceptors(BoundedMultipartInterceptor('files', 10, true))
  multiple(@UploadedFiles() files: Express.Multer.File[]) {
    service(files.map((file) => file.path));
    return { sizes: files.map((file) => file.size) };
  }

  @Post('failure')
  @UseInterceptors(BoundedMultipartInterceptor('file', 1, false, ['description']))
  failure(@UploadedFile() file: Express.Multer.File): never {
    service(file.path);
    throw new ForbiddenException();
  }

  @Post('replace')
  @HttpCode(200)
  @UseInterceptors(BoundedMultipartInterceptor('file', 1, false, ['imgUrl']))
  replace(@UploadedFile() file: Express.Multer.File, @Body('imgUrl') imgUrl: unknown) {
    service(file.path);
    return { size: file.size, imgUrl };
  }
}

interface MultipartPart {
  name: string;
  content: Buffer;
  filename?: string;
}

function multipart(parts: MultipartPart[], close = true): Buffer {
  const chunks: Buffer[] = [];
  for (const part of parts) {
    const disposition = `Content-Disposition: form-data; name="${part.name}"${part.filename ? `; filename="${part.filename}"` : ''}`;
    chunks.push(
      Buffer.from(
        `--${BOUNDARY}\r\n${disposition}\r\n${part.filename ? 'Content-Type: image/png\r\n' : ''}\r\n`,
      ),
      part.content,
      Buffer.from('\r\n'),
    );
  }
  if (close) chunks.push(Buffer.from(`--${BOUNDARY}--\r\n`));
  return Buffer.concat(chunks);
}

interface HttpResult {
  status: number;
  body: unknown;
  headers: Record<string, unknown>;
}

function chunkedRequest(
  url: URL,
  body: Buffer,
  extraHeaders: Record<string, string> = {},
): Promise<HttpResult> {
  return new Promise((resolveResult, reject) => {
    const outgoing = httpRequest(
      url,
      {
        method: 'POST',
        headers: {
          'content-type': `multipart/form-data; boundary=${BOUNDARY}`,
          'x-correlation-id': 'multipart-test',
          ...extraHeaders,
        },
      },
      (response) => {
        const chunks: Buffer[] = [];
        response.on('data', (chunk: unknown) => {
          if (Buffer.isBuffer(chunk)) chunks.push(chunk);
        });
        response.on('error', reject);
        response.on('end', () => {
          try {
            const parsed: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'));
            resolveResult({
              status: response.statusCode ?? 0,
              body: parsed,
              headers: response.headers,
            });
          } catch (error: unknown) {
            reject(error instanceof Error ? error : new Error('Invalid JSON response.'));
          }
        });
      },
    );
    outgoing.on('error', reject);
    // Multiple writes deliberately use chunked transfer without any Content-Length header.
    for (let offset = 0; offset < body.length; offset += 16 * 1024)
      outgoing.write(body.subarray(offset, offset + 16 * 1024));
    outgoing.end();
  });
}

describe('bounded multipart parser over real chunked HTTP', () => {
  let app: NestExpressApplication;
  let baseUrl: string;
  let scratchRoot: string;
  let scratch: string;
  let uploadDirectory: string;
  const logger = { log: jest.fn(), warn: jest.fn(), error: jest.fn() };

  beforeAll(async () => {
    scratchRoot = resolve(
      process.env.OMNIDINE_STORAGE_TEST_ROOT ??
        process.env.OMNIDINE_OUTPUT_DIR ??
        join(process.env.CODEX_HOME ?? join(homedir(), '.codex'), 'test-artifacts', 'omnidine'),
    );
    const repository = resolve(__dirname, '../..');
    const repositoryRelative = relative(repository, scratchRoot);
    if (
      repositoryRelative === '' ||
      (!repositoryRelative.startsWith(`..${sep}`) &&
        repositoryRelative !== '..' &&
        !isAbsolute(repositoryRelative))
    )
      throw new Error('Multipart tests require a scratch root outside the repository.');
    await mkdir(scratchRoot, { recursive: true });
    scratch = await mkdtemp(join(scratchRoot, 'multipart-'));
    uploadDirectory = join(scratch, 'uploads');
    const config = new AppConfigService(
      new ConfigService({
        upload: {
          enabled: true,
          destination: uploadDirectory,
          maxFileSize: MULTIPART_FILE_LIMIT,
          allowedMimeTypes: ['image/png'],
        },
      }),
    );
    const module = await Test.createTestingModule({
      controllers: [MultipartController],
      providers: [
        AsyncUploadGuard,
        { provide: AppConfigService, useValue: config },
        { provide: AppLoggerService, useValue: logger },
        { provide: APP_FILTER, useClass: ApiExceptionFilter },
        { provide: APP_INTERCEPTOR, useClass: ResponseEnvelopeInterceptor },
      ],
    }).compile();
    app = module.createNestApplication<NestExpressApplication>({
      logger: false,
      bodyParser: false,
    });
    const correlation = new CorrelationIdMiddleware();
    app.use(correlation.use.bind(correlation));
    await app.listen(0, '127.0.0.1');
    baseUrl = await app.getUrl();
  });

  beforeEach(() => {
    service.mockClear();
    guardEntered = undefined;
    guardRelease = undefined;
  });

  afterEach(async () => {
    if (!uploadDirectory) return;
    try {
      expect(await readdir(uploadDirectory)).toEqual([]);
    } catch (error: unknown) {
      if (
        typeof error !== 'object' ||
        error === null ||
        !('code' in error) ||
        error.code !== 'ENOENT'
      )
        throw error;
    }
  });

  afterAll(async () => {
    if (app) await app.close();
    if (!scratch) return;
    const difference = relative(scratchRoot, scratch);
    if (
      difference === '' ||
      difference === '..' ||
      difference.startsWith(`..${sep}`) ||
      isAbsolute(difference)
    )
      throw new Error('Refusing unsafe multipart scratch cleanup.');
    await rm(scratch, { recursive: true, force: true });
  });

  it('waits for async guards, parses four bytes intact and cleans the temporary file', async () => {
    let release = (): void => {};
    const entered = new Promise<void>((resolveEntered) => {
      guardEntered = resolveEntered;
    });
    guardRelease = new Promise<void>((resolveRelease) => {
      release = resolveRelease;
    });
    const result = chunkedRequest(
      new URL('/multipart/single', baseUrl),
      multipart([{ name: 'file', filename: 'tiny.png', content: Buffer.from('abcd') }]),
    );
    await entered;
    try {
      expect(guardFlowing).not.toBe(true);
      expect(guardTransferEncoding).toBe('chunked');
      expect(guardContentLength).toBeUndefined();
      expect(service).not.toHaveBeenCalled();
    } finally {
      release();
    }
    expect(await result).toMatchObject({
      status: 200,
      body: { success: true, data: { size: 4, bytes: 4 } },
    });
    expect(service).toHaveBeenCalledTimes(1);
  });

  it('rejects a file above 5 MiB before service or temporary file writes', async () => {
    const result = await chunkedRequest(
      new URL('/multipart/single', baseUrl),
      multipart([
        { name: 'file', filename: 'large.png', content: Buffer.alloc(MULTIPART_FILE_LIMIT + 1) },
      ]),
    );
    expect(result).toMatchObject({
      status: 413,
      body: {
        errorCode: 'VALIDATION_001',
        details: { reason: 'PAYLOAD_TOO_LARGE' },
        correlationId: 'multipart-test',
      },
    });
    expect(service).not.toHaveBeenCalled();
  });

  it('accepts the exact 5 MiB file boundary', async () => {
    const result = await chunkedRequest(
      new URL('/multipart/single', baseUrl),
      multipart([
        { name: 'file', filename: 'exact.png', content: Buffer.alloc(MULTIPART_FILE_LIMIT) },
      ]),
    );
    expect(result).toMatchObject({
      status: 200,
      body: { data: { size: MULTIPART_FILE_LIMIT, bytes: MULTIPART_FILE_LIMIT } },
    });
    expect(service).toHaveBeenCalledTimes(1);
  });

  it('counts fields and framing together with file bytes against the 6 MiB cap', async () => {
    const body = multipart([
      { name: 'file', filename: 'first.png', content: Buffer.alloc(4 * 1024 * 1024) },
      { name: 'description', content: Buffer.alloc(2 * 1024 * 1024, 'x') },
    ]);
    expect(body.length).toBeGreaterThan(MULTIPART_BODY_LIMIT);
    const result = await chunkedRequest(new URL('/multipart/single', baseUrl), body);
    expect(result).toMatchObject({
      status: 413,
      body: { details: { reason: 'PAYLOAD_TOO_LARGE' } },
    });
    expect(service).not.toHaveBeenCalled();
  });

  it('caps multiple files collectively even when each file is below 5 MiB', async () => {
    const result = await chunkedRequest(
      new URL('/multipart/multiple', baseUrl),
      multipart([
        { name: 'files', filename: 'one.png', content: Buffer.alloc(3 * 1024 * 1024) },
        { name: 'files', filename: 'two.png', content: Buffer.alloc(3 * 1024 * 1024) },
      ]),
    );
    expect(result).toMatchObject({
      status: 413,
      body: { details: { reason: 'PAYLOAD_TOO_LARGE' } },
    });
    expect(service).not.toHaveBeenCalled();
  });

  it('accepts exact 6 MiB including framing, and one more byte fails', async () => {
    const parts = [
      { name: 'file', filename: 'small.png', content: Buffer.from('abcd') },
      { name: 'description', content: Buffer.alloc(0) },
    ];
    const emptyLength = multipart(parts).length;
    parts[1].content = Buffer.alloc(MULTIPART_BODY_LIMIT - emptyLength, 'x');
    const exact = multipart(parts);
    expect(exact.length).toBe(MULTIPART_BODY_LIMIT);
    expect(await chunkedRequest(new URL('/multipart/single', baseUrl), exact)).toMatchObject({
      status: 200,
    });
    expect(service).toHaveBeenCalledTimes(1);
    service.mockClear();
    parts[1].content = Buffer.alloc(MULTIPART_BODY_LIMIT - emptyLength + 1, 'x');
    expect(
      await chunkedRequest(new URL('/multipart/single', baseUrl), multipart(parts)),
    ).toMatchObject({ status: 413 });
    expect(service).not.toHaveBeenCalled();
  });

  it('retains fields and multiple-file shapes and cleans files after handler failure', async () => {
    const small = multipart([
      { name: 'file', filename: 'small.png', content: Buffer.from('abcd') },
      { name: 'description', content: Buffer.from('field value') },
    ]);
    expect(await chunkedRequest(new URL('/multipart/single', baseUrl), small)).toMatchObject({
      status: 200,
      body: { data: { description: 'field value' } },
    });
    expect(
      await chunkedRequest(
        new URL('/multipart/multiple', baseUrl),
        multipart([
          { name: 'files', filename: 'one.png', content: Buffer.from('abcd') },
          { name: 'files', filename: 'two.png', content: Buffer.from('efgh') },
        ]),
      ),
    ).toMatchObject({ status: 200, body: { data: { sizes: [4, 4] } } });
    expect(await chunkedRequest(new URL('/multipart/failure', baseUrl), small)).toMatchObject({
      status: 403,
    });
    expect(service).toHaveBeenCalledTimes(3);
  });

  it('does not create temporary files for malformed multipart or denied requests', async () => {
    const body = multipart(
      [{ name: 'file', filename: 'small.png', content: Buffer.from('abcd') }],
      false,
    );
    expect(await chunkedRequest(new URL('/multipart/single', baseUrl), body)).toMatchObject({
      status: 400,
    });
    expect(
      await chunkedRequest(new URL('/multipart/single', baseUrl), body, {
        'x-deny-upload': 'true',
      }),
    ).toMatchObject({ status: 403 });
    expect(service).not.toHaveBeenCalled();
  });

  it('preserves the legacy replace scalar field and rejects duplicate scalars without accumulation', async () => {
    const file = { name: 'file', filename: 'small.png', content: Buffer.from('abcd') };
    const imgUrl = { name: 'imgUrl', content: Buffer.from('https://example.test/old.png') };
    expect(
      await chunkedRequest(new URL('/multipart/replace', baseUrl), multipart([file, imgUrl])),
    ).toMatchObject({
      status: 200,
      body: { data: { size: 4, imgUrl: 'https://example.test/old.png' } },
    });
    service.mockClear();
    const duplicateFields = Array.from({ length: 256 }, () => imgUrl);
    const result = await chunkedRequest(
      new URL('/multipart/replace', baseUrl),
      multipart([file, ...duplicateFields]),
    );
    expect(result).toMatchObject({
      status: 400,
      body: { errorCode: 'VALIDATION_001', details: { reason: 'INVALID_PAYLOAD' } },
    });
    expect(service).not.toHaveBeenCalled();
  });

  it('rejects text fields on a file-only route and excess file parts before service writes', async () => {
    const files = Array.from({ length: 11 }, (_, index) => ({
      name: 'files',
      filename: `${index}.png`,
      content: Buffer.from('abcd'),
    }));
    expect(
      await chunkedRequest(new URL('/multipart/multiple', baseUrl), multipart(files)),
    ).toMatchObject({ status: 400 });
    expect(
      await chunkedRequest(
        new URL('/multipart/multiple', baseUrl),
        multipart([{ name: 'description', content: Buffer.from('unknown') }]),
      ),
    ).toMatchObject({ status: 400 });
    expect(service).not.toHaveBeenCalled();
  });
});
