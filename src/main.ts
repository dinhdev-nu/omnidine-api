import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import * as compression from 'compression';
import * as cookieParser from 'cookie-parser';
import { json } from 'express';
import type { NextFunction, Request, Response } from 'express';
import helmet from 'helmet';
import { Server } from 'node:http';
import { AppConfigService } from './config/config.service';
import { ApiException } from './infrastructure/http/exceptions/api.exception';
import { ERROR_CODES } from './infrastructure/http/constants/error-codes';
import { CorrelationIdMiddleware } from './infrastructure/http/middleware/correlation-id.middleware';
import { setupSwagger } from './infrastructure/http/swagger.setup';
import { AppLoggerService } from './infrastructure/logging/logger.service';
import { AppModule } from './app.module';

export async function createApplication(): Promise<NestExpressApplication> {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    bodyParser: false,
    bufferLogs: true,
    abortOnError: false,
  });
  const config = app.get(AppConfigService);
  app.useLogger(app.get(AppLoggerService));
  app.enableShutdownHooks(['SIGTERM', 'SIGINT']);
  app.set('trust proxy', config.app.trustProxy);

  const correlation = app.get(CorrelationIdMiddleware);
  app.use(correlation.use.bind(correlation));
  // Parser failures must retain CORS headers so browser clients can read their error envelope.
  app.enableCors({ ...config.corsOptions, exposedHeaders: ['X-Correlation-ID', 'Retry-After'] });
  app.use(helmet());
  app.use(
    '/api-docs',
    helmet({
      contentSecurityPolicy: {
        directives: { scriptSrc: ["'self'", "'unsafe-inline'"] },
      },
    }),
  );
  app.use(compression());
  app.use(cookieParser());
  app.use((request: Request, _response: Response, next: NextFunction): void => {
    const length = request.headers['content-length'];
    if (request.is('multipart/form-data') && length && Number(length) > 6 * 1_024 * 1_024) {
      // Drain a rejected body before replying so a large in-flight write does not reset the socket.
      // The server request timeout bounds a client that never completes its body.
      request.once('end', () => {
        next(
          new ApiException(413, ERROR_CODES.VALIDATION, 'Payload is too large.', {
            reason: 'PAYLOAD_TOO_LARGE',
          }),
        );
      });
      request.once('error', () => undefined);
      request.resume();
      return;
    }
    next();
  });
  app.use(json({ limit: '1mb', strict: true }));
  const server: unknown = app.getHttpServer();
  if (!(server instanceof Server)) throw new Error('An HTTP server is required');
  server.requestTimeout = 10_000;
  server.headersTimeout = 10_000;
  server.keepAliveTimeout = 5_000;
  setupSwagger(app);
  return app;
}

async function bootstrap(): Promise<void> {
  const app = await createApplication();
  const config = app.get(AppConfigService);
  await app.listen(config.app.port, config.app.host);
  app.get(AppLoggerService).log('Application is listening', { event: 'application.started' });
}

if (require.main === module) {
  void bootstrap().catch(() => {
    process.stderr.write('{"level":"error","message":"Application bootstrap failed"}\n');
    process.exit(1);
  });
}
