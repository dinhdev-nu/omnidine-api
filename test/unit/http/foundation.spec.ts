import type { ArgumentMetadata } from '@nestjs/common';
import { ExecutionContextHost } from '@nestjs/core/helpers/execution-context-host';
import { Reflector } from '@nestjs/core';
import { firstValueFrom, NEVER } from 'rxjs';
import { ERROR_CODES } from 'src/infrastructure/http/constants/error-codes';
import { RawResponse } from 'src/infrastructure/http/decorators/raw-response.decorator';
import { PaginationQueryDto } from 'src/infrastructure/http/dto/pagination-query.dto';
import { ApiException } from 'src/infrastructure/http/exceptions/api.exception';
import { RequestTimeoutInterceptor } from 'src/infrastructure/http/interceptors/request-timeout.interceptor';
import { isCorrelationId } from 'src/infrastructure/http/middleware/correlation-id.middleware';
import { ObjectIdPipe } from 'src/infrastructure/http/pipes/object-id.pipe';
import { createValidationPipe } from 'src/infrastructure/http/pipes/strict-validation.pipe';
import { requestLogPath, requestPath } from 'src/infrastructure/http/types/http.types';

class TimeoutController {
  ordinary(this: void): void {}

  @RawResponse()
  probe(this: void): void {}
}

describe('HTTP foundation primitives', () => {
  it.each([
    ['/public/tables/664f1a2b-3c4d-45e6-a7a8-b90011223344', '/public/tables/:qrCode'],
    ['/api/v1/public/tables/invalid-token?token=private', '/api/v1/public/tables/:qrCode'],
    ['/PUBLIC/TABLES/664F1A2B-3C4D-45E6-A7A8-B90011223344/', '/PUBLIC/TABLES/:qrCode/'],
    ['/public/tables/invalid%2Ftoken', '/public/tables/:qrCode'],
  ])(
    'redacts scan tokens in log paths including malformed and prefixed requests: %s',
    (url, expected) => {
      expect(requestLogPath({ originalUrl: url, url: '/' })).toBe(expected);
    },
  );

  it('preserves response paths and unrelated resource IDs while omitting query strings from logs', () => {
    const scan = '/public/tables/664f1a2b-3c4d-45e6-a7a8-b90011223344';
    expect(requestPath({ originalUrl: `${scan}?token=private`, url: '/' })).toBe(scan);
    const resource = '/restaurants/664f1a2b3c4d5e6f7a8b9001/tables/664f1a2b3c4d5e6f7a8b9002';
    expect(requestLogPath({ originalUrl: '', url: `${resource}?token=private` })).toBe(resource);
  });

  it('accepts bounded correlation IDs and replaces unsafe header shapes', () => {
    expect(isCorrelationId('demo-request:123')).toBe(true);
    for (const value of [
      '',
      'a'.repeat(129),
      'request\r\nInjected: true',
      ['one', 'two'],
      undefined,
    ]) {
      expect(isCorrelationId(value)).toBe(false);
    }
  });

  it('validates exact 24-hex IDs before constructing an ObjectId', () => {
    const pipe = new ObjectIdPipe();
    expect(pipe.transform('664f1a2b3c4d5e6f7a8b9001').toHexString()).toBe(
      '664f1a2b3c4d5e6f7a8b9001',
    );
    for (const value of ['short', 'z'.repeat(24), 123, null, {}]) {
      expect(() => pipe.transform(value)).toThrow(ApiException);
    }
  });

  it('validates pagination defaults, bounds and unknown query fields', async () => {
    const pipe = createValidationPipe();
    const metadata: ArgumentMetadata = {
      type: 'query',
      metatype: PaginationQueryDto,
    };
    await expect(pipe.transform({}, metadata)).resolves.toEqual({
      page: 1,
      limit: 20,
    });
    await expect(pipe.transform({ page: '2', limit: '100' }, metadata)).resolves.toEqual({
      page: 2,
      limit: 100,
    });
    for (const query of [
      { page: '0' },
      { page: '1e2' },
      { page: ' 1' },
      { limit: '101' },
      { limit: null },
      { token: 'secret' },
      JSON.parse('{"__proto__":{"polluted":true}}') as unknown,
      { constructor: 'forbidden' },
    ]) {
      await expect(pipe.transform(query, metadata)).rejects.toMatchObject({
        errorCode: ERROR_CODES.VALIDATION,
        details: { reason: 'INVALID_PAYLOAD' },
      });
    }
  });

  it('rejects deeply nested unknown JSON before the transformer can exhaust its stack', async () => {
    const payload: unknown = JSON.parse('{"nested":'.repeat(6000) + 'null' + '}'.repeat(6000));
    await expect(
      createValidationPipe().transform(payload, { type: 'body', metatype: PaginationQueryDto }),
    ).rejects.toMatchObject({
      errorCode: ERROR_CODES.VALIDATION,
      details: { reason: 'INVALID_PAYLOAD' },
    });
  });

  it('reports HTTP timeout as an unknown result rather than an assumed rollback', async () => {
    jest.useFakeTimers();
    try {
      const interceptor = new RequestTimeoutInterceptor(new Reflector());
      const context = new ExecutionContextHost(
        [],
        TimeoutController,
        TimeoutController.prototype.ordinary,
      );
      const result = firstValueFrom(interceptor.intercept(context, { handle: () => NEVER }));
      const assertion = expect(result).rejects.toMatchObject({
        errorCode: ERROR_CODES.INTERNAL,
        details: { reason: 'RESULT_UNKNOWN' },
      });
      await jest.advanceTimersByTimeAsync(10_000);
      await assertion;
    } finally {
      jest.useRealTimers();
    }
  });

  it('leaves a raw probe observable outside the generic HTTP timeout', () => {
    const interceptor = new RequestTimeoutInterceptor(new Reflector());
    const context = new ExecutionContextHost(
      [],
      TimeoutController,
      TimeoutController.prototype.probe,
    );
    expect(interceptor.intercept(context, { handle: () => NEVER })).toBe(NEVER);
  });
});
