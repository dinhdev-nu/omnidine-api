import { SwaggerModule } from '@nestjs/swagger';
import type { INestApplication } from '@nestjs/common';
import type { OpenAPIObject } from '@nestjs/swagger';
import { JSON_SCHEMA, load } from 'js-yaml';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isOpenApiDocument(value: unknown): value is OpenAPIObject {
  return (
    isRecord(value) &&
    value.openapi === '3.0.3' &&
    isRecord(value.info) &&
    typeof value.info.title === 'string' &&
    typeof value.info.version === 'string' &&
    isRecord(value.paths) &&
    Object.keys(value.paths).every((path) => path.startsWith('/'))
  );
}

export function loadOpenApiDocument(filePath = join(__dirname, 'openapi.yaml')): OpenAPIObject {
  const document: unknown = load(readFileSync(filePath, 'utf8'), {
    schema: JSON_SCHEMA,
  });
  if (!isOpenApiDocument(document)) throw new Error('The packaged OpenAPI document is invalid.');
  return document;
}

export function setupSwagger(app: INestApplication): void {
  SwaggerModule.setup('api-docs', app, loadOpenApiDocument(), {
    jsonDocumentUrl: '/api-docs-json',
    swaggerOptions: { persistAuthorization: false },
  });
}
