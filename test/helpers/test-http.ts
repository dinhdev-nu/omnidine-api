import type { NestExpressApplication } from '@nestjs/platform-express';
import { Server } from 'node:http';
import { record, string } from './auth-test-app';
import type { AuthHttpResult } from './auth-test-app';
import { checkExchange } from './openapi-contract';

export type TestRequest = (
  path: string,
  body?: unknown,
  options?: { method?: string; token?: string | null; headers?: Record<string, string> },
) => Promise<AuthHttpResult>;

export function createTestRequest(
  app: NestExpressApplication,
  allowedOrigins: string,
): TestRequest {
  const server: unknown = app.getHttpServer();
  if (!(server instanceof Server)) throw new Error('Expected HTTP server.');
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Expected test listener.');
  const url = `http://127.0.0.1:${address.port}`;
  const origin = string(allowedOrigins?.split(',')[0]);

  return async (path, body, options = {}) => {
    const method = options.method ?? (body === undefined ? 'GET' : 'POST');
    const response = await fetch(url + path, {
      method,
      headers: {
        ...options.headers,
        Connection: 'close',
        'Content-Type': 'application/json',
        Origin: origin,
        'X-Requested-With': 'OmniDine',
        ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(15_000),
    });
    const parsed = record(await response.json());
    checkExchange(method, path, body, response, parsed);
    return {
      status: response.status,
      body: parsed,
      data: parsed.data ? record(parsed.data) : {},
      cookie: response.headers.get('set-cookie'),
      retryAfter: response.headers.get('retry-after'),
    };
  };
}
