import { Body, Controller, Get, HttpCode, HttpException, Param, Post, Query } from '@nestjs/common';
import { APP_FILTER, APP_INTERCEPTOR } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { IsBoolean, IsString } from 'class-validator';
import { agent as request } from 'supertest';
import { Types } from 'mongoose';
import { ERROR_CODES } from 'src/infrastructure/http/constants/error-codes';
import { RawResponse } from 'src/infrastructure/http/decorators/raw-response.decorator';
import { PaginationQueryDto } from 'src/infrastructure/http/dto/pagination-query.dto';
import { ApiException } from 'src/infrastructure/http/exceptions/api.exception';
import { ApiExceptionFilter } from 'src/infrastructure/http/filters/api-exception.filter';
import { HttpLoggingInterceptor } from 'src/infrastructure/http/interceptors/http-logging.interceptor';
import { ResponseEnvelopeInterceptor } from 'src/infrastructure/http/interceptors/response-envelope.interceptor';
import { CorrelationIdMiddleware } from 'src/infrastructure/http/middleware/correlation-id.middleware';
import { ObjectIdPipe } from 'src/infrastructure/http/pipes/object-id.pipe';
import { createValidationPipe } from 'src/infrastructure/http/pipes/strict-validation.pipe';
import { AppLoggerService } from 'src/infrastructure/logging/logger.service';

class EchoDto {
  @IsString()
  name!: string;

  @IsBoolean()
  enabled!: boolean;
}

@Controller('foundation')
class FoundationController {
  @Get('data')
  data() {
    return { message: 'A domain message', data: { value: false }, count: 0 };
  }

  @Post('echo')
  @HttpCode(200)
  echo(@Body() body: EchoDto): EchoDto {
    return body;
  }

  @Get('query')
  query(@Query() query: PaginationQueryDto): PaginationQueryDto {
    return query;
  }

  @Get('id/:id')
  id(@Param('id', ObjectIdPipe) id: Types.ObjectId): Types.ObjectId {
    return id;
  }

  @Get('error')
  error(): never {
    throw new ApiException(
      409,
      ERROR_CODES.CONFLICT,
      'Order changed.',
      Object.assign({ reason: 'STALE_VERSION', current_version: 5 }, { password: 'secret' }),
    );
  }

  @Get('unsafe-details')
  unsafeDetails(): never {
    throw new ApiException(409, ERROR_CODES.CONFLICT, 'Order changed.', {
      reason: 'password=secret',
      field_errors: { password: ['private-field-value'] },
    });
  }

  @Get('unsafe')
  unsafe(): never {
    throw new Error('password=secret provider-token=private');
  }

  @Get('framework')
  framework(): never {
    throw new HttpException('provider token=secret', 503);
  }

  @Get('provider-status')
  providerStatus(): never {
    throw Object.assign(new Error('provider token=secret'), {
      status: 401,
      errorCode: ERROR_CODES.TOKEN_EXPIRED,
      details: {
        reason: 'ACCESS_TOKEN_EXPIRED',
        field_errors: { password: ['provider-secret-value'] },
      },
    });
  }

  @Get('raw')
  @RawResponse()
  raw() {
    return { status: 'ok', timestamp: new Date().toISOString() };
  }
}

describe('HTTP foundation pipeline', () => {
  let app: NestExpressApplication;
  const logger = { log: jest.fn(), warn: jest.fn(), error: jest.fn() };

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [FoundationController],
      providers: [
        { provide: AppLoggerService, useValue: logger },
        { provide: APP_FILTER, useClass: ApiExceptionFilter },
        { provide: APP_INTERCEPTOR, useClass: HttpLoggingInterceptor },
        { provide: APP_INTERCEPTOR, useClass: ResponseEnvelopeInterceptor },
      ],
    }).compile();
    app = module.createNestApplication<NestExpressApplication>({
      bodyParser: false,
      logger: false,
    });
    const correlation = new CorrelationIdMiddleware();
    app.use(correlation.use.bind(correlation));
    app.useBodyParser('json', { limit: '1mb' });
    app.useGlobalPipes(createValidationPipe());
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  it('wraps typed data without interpreting domain message/data fields', async () => {
    const result = await request(app.getHttpServer())
      .get('/foundation/data')
      .set('X-Correlation-ID', 'client-request-1')
      .expect(200);
    expect(result.body).toMatchObject({
      success: true,
      statusCode: 200,
      message: 'Request was successful',
      correlationId: 'client-request-1',
      data: { message: 'A domain message', data: { value: false }, count: 0 },
    });
    expect(result.headers['x-correlation-id']).toBe('client-request-1');
    expect(result.body).toHaveProperty('timestamp');
  });

  it('replaces oversized correlation IDs and keeps probes raw', async () => {
    const result = await request(app.getHttpServer())
      .get('/foundation/raw')
      .set('X-Correlation-ID', 'x'.repeat(129))
      .expect(200);
    expect(result.body).toMatchObject({ status: 'ok' });
    expect(result.body).toHaveProperty('timestamp');
    expect(result.body).not.toHaveProperty('success');
    expect(result.headers['x-correlation-id']).toMatch(/^[a-f0-9-]{36}$/);
  });

  it('rejects unknown body/query, null and implicit boolean conversion without echoing values', async () => {
    await request(app.getHttpServer())
      .post('/foundation/echo')
      .send({ name: 'a', enabled: false })
      .expect(200);
    for (const body of [
      { name: 'a', enabled: false, secret: 'do-not-echo' },
      { name: 'a', enabled: 'false' },
      { name: null, enabled: false },
    ]) {
      const result = await request(app.getHttpServer())
        .post('/foundation/echo')
        .send(body)
        .expect(400);
      expect(result.body).toMatchObject({
        success: false,
        errorCode: ERROR_CODES.VALIDATION,
        details: { reason: 'INVALID_PAYLOAD' },
      });
      expect(result.text).not.toContain('do-not-echo');
    }
    await request(app.getHttpServer()).get('/foundation/query?extra=secret').expect(400);
    const defaults = await request(app.getHttpServer()).get('/foundation/query').expect(200);
    expect(defaults.body).toMatchObject({ data: { page: 1, limit: 20 } });
  });

  it('returns canonical 400 for a 66 KB unknown JSON tree with 6000 nested objects', async () => {
    const body = '{"nested":'.repeat(6000) + 'null' + '}'.repeat(6000);
    expect(Buffer.byteLength(body)).toBe(66004);
    const result = await request(app.getHttpServer())
      .post('/foundation/echo')
      .set('Content-Type', 'application/json')
      .set('X-Correlation-ID', 'deep-json-request')
      .send(body)
      .expect(400);
    expect(result.body).toMatchObject({
      success: false,
      errorCode: ERROR_CODES.VALIDATION,
      details: { reason: 'INVALID_PAYLOAD' },
      correlationId: 'deep-json-request',
    });
    expect(result.text).not.toContain('RangeError');
  });

  it('maps unsupported parser charset and content encoding to canonical 400', async () => {
    const headers = [
      { 'Content-Type': 'application/json; charset=unknown-omnidine' },
      { 'Content-Type': 'application/json', 'Content-Encoding': 'compress' },
    ];
    for (const header of headers) {
      const result = await request(app.getHttpServer())
        .post('/foundation/echo')
        .set(header)
        .set('X-Correlation-ID', 'parser-rejection')
        .send('{"name":"a","enabled":false}')
        .expect(400);
      expect(result.body).toMatchObject({
        success: false,
        errorCode: ERROR_CODES.VALIDATION,
        details: { reason: 'INVALID_PAYLOAD' },
        correlationId: 'parser-rejection',
      });
    }
  });

  it('does not treat an unknown provider error status as an HTTP authentication failure', async () => {
    const result = await request(app.getHttpServer())
      .get('/foundation/provider-status?token=secret')
      .expect(500);
    expect(result.body).toMatchObject({
      success: false,
      errorCode: ERROR_CODES.INTERNAL,
      details: null,
      path: '/foundation/provider-status',
    });
    expect(result.text).not.toContain('secret');
    expect(JSON.stringify(logger.error.mock.calls)).not.toContain('ACCESS_TOKEN_EXPIRED');
  });

  it('normalizes canonical conflicts and strips non-contract detail fields', async () => {
    const result = await request(app.getHttpServer())
      .get('/foundation/error?token=secret')
      .set('X-Correlation-ID', 'canonical-conflict')
      .expect(409);
    expect(result.body).toMatchObject({
      success: false,
      errorCode: ERROR_CODES.CONFLICT,
      path: '/foundation/error',
      details: { reason: 'STALE_VERSION', current_version: 5 },
    });
    expect(result.body).not.toHaveProperty('details.password');
    expect(result.text).not.toContain('secret');
    expect(logger.warn).toHaveBeenCalledWith(
      'HTTP request rejected',
      expect.objectContaining({
        correlationId: 'canonical-conflict',
        method: 'GET',
        path: '/foundation/error',
        statusCode: 409,
        errorCode: ERROR_CODES.CONFLICT,
        reason: 'STALE_VERSION',
      }),
    );

    const unsafe = await request(app.getHttpServer())
      .get('/foundation/unsafe-details?token=secret')
      .set('X-Correlation-ID', 'unsafe-conflict')
      .expect(409);
    expect(unsafe.body).toHaveProperty('details', { reason: 'CONFLICT' });
    expect(logger.warn).toHaveBeenCalledWith(
      'HTTP request rejected',
      expect.objectContaining({
        correlationId: 'unsafe-conflict',
        path: '/foundation/unsafe-details',
        reason: 'CONFLICT',
      }),
    );
    expect(JSON.stringify([unsafe.body, logger.warn.mock.calls])).not.toContain('secret');
    expect(JSON.stringify(logger.warn.mock.calls)).not.toContain('private-field-value');
  });

  it('does not expose unknown framework/provider error payloads, path queries or logs', async () => {
    const unknown = await request(app.getHttpServer())
      .get('/foundation/unsafe?token=secret')
      .expect(500);
    const framework = await request(app.getHttpServer())
      .get('/foundation/framework?token=secret')
      .expect(503);
    const missing = await request(app.getHttpServer()).get('/missing?token=secret').expect(404);
    expect(unknown.body).toMatchObject({
      errorCode: ERROR_CODES.INTERNAL,
      details: null,
      path: '/foundation/unsafe',
    });
    expect(framework.body).toMatchObject({
      errorCode: ERROR_CODES.INTERNAL,
      details: { reason: 'DEPENDENCY_UNAVAILABLE' },
    });
    expect(missing.body).toMatchObject({
      errorCode: ERROR_CODES.NOT_FOUND,
      path: '/missing',
    });
    expect(
      JSON.stringify([
        unknown.body,
        framework.body,
        missing.body,
        logger.log.mock.calls,
        logger.warn.mock.calls,
        logger.error.mock.calls,
      ]),
    ).not.toContain('secret');
  });

  it('returns correlated canonical errors for malformed JSON and the actual JSON byte limit', async () => {
    const malformed = await request(app.getHttpServer())
      .post('/foundation/echo')
      .set('Content-Type', 'application/json')
      .send('{"token":"secret"')
      .expect(400);
    expect(malformed.body).toMatchObject({
      errorCode: ERROR_CODES.VALIDATION,
      details: { reason: 'INVALID_PAYLOAD' },
    });
    expect(malformed.text).not.toContain('secret');
    const oversized = await request(app.getHttpServer())
      .post('/foundation/echo')
      .send({ name: 'a'.repeat(1024 * 1024), enabled: true })
      .expect(413);
    expect(oversized.body).toMatchObject({
      errorCode: ERROR_CODES.VALIDATION,
      details: { reason: 'PAYLOAD_TOO_LARGE' },
    });
    expect(oversized.body).toHaveProperty('correlationId', oversized.headers['x-correlation-id']);
    const correlationId: unknown = oversized.headers['x-correlation-id'];
    if (typeof correlationId !== 'string') throw new Error('Correlation header is missing.');
    const durationMs: unknown = expect.any(Number);
    expect(logger.warn).toHaveBeenCalledWith(
      'HTTP request rejected',
      expect.objectContaining({
        statusCode: 413,
        durationMs,
        correlationId,
      }),
    );
  });
});
