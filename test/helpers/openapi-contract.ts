import type { OpenAPIObject } from '@nestjs/swagger';
import Ajv from 'ajv';
import addFormats from 'ajv-formats';
import { loadOpenApiDocument } from 'src/infrastructure/http/swagger.setup';

const document = loadOpenApiDocument();
const schemaId = 'urn:omnidine:api';
// OpenAPI 3.0 adds annotations (example, discriminator, x-*) to the JSON schemas.
const ajv = addFormats(new Ajv({ strictSchema: false, inlineRefs: false }));
ajv.addSchema(document, schemaId);

const METHODS = ['get', 'post', 'put', 'patch', 'delete', 'head', 'options', 'trace'] as const;

export function operations(api: OpenAPIObject) {
  return Object.entries(api.paths).flatMap(([path, item]) => {
    const pattern = new RegExp(`^${path.replace(/\{\w+\}/gu, '[^/]+')}$`, 'u');
    return METHODS.flatMap((method) => {
      const operation = item[method];
      if (!operation) return [];
      const security = operation.security ?? api.security ?? [];
      return [
        {
          key: `${method} ${path}`,
          method: method.toUpperCase(),
          path,
          pattern,
          operation,
          bearer: security.some((scheme) => Object.hasOwn(scheme, 'BearerAuth')),
        },
      ];
    });
  });
}

export const contract = operations(document);

function validate(schema: string | object, value: unknown, label: string): void {
  const check = typeof schema === 'string' ? ajv.getSchema(schemaId + schema) : ajv.compile(schema);
  if (!check) throw new Error(`Missing OpenAPI schema for ${label}.`);
  if (!check(value)) {
    // Only describe the schema violation. Auth payloads and QR values must stay out of artifacts.
    throw new Error(`${label} violates OpenAPI: ${ajv.errorsText(check.errors)}`);
  }
}

export function checkExchange(
  method: string,
  path: string,
  requestBody: unknown,
  response: Response,
  result: Record<string, unknown>,
): void {
  const pathname = path.split('?')[0];
  const route = contract.find((r) => r.method === method.toUpperCase() && r.pattern.test(pathname));
  if (!route) {
    // Some suites mount isolated authorization probes or verify removed routes return 404.
    if (response.status === 404 || /^\/(?:auth|tenant)-test\//u.test(pathname)) return;
    throw new Error('Test reached an operation missing from OpenAPI.');
  }
  const { operation } = route;
  const label = `${operation.operationId} HTTP ${response.status}`;
  const declared = operation.responses[String(response.status)];
  if (!declared) throw new Error(`Undeclared status for ${label}.`);
  const definition =
    '$ref' in declared
      ? document.components?.responses?.[declared.$ref.split('/').at(-1) ?? '']
      : declared;
  const schema =
    definition && 'content' in definition
      ? definition.content?.['application/json']?.schema
      : undefined;
  if (!schema || !('$ref' in schema)) throw new Error(`Missing JSON schema for ${label}.`);
  validate(schema.$ref, result, label);
  const correlation = response.headers.get('x-correlation-id');
  if (!correlation || (!pathname.startsWith('/health') && correlation !== result.correlationId))
    throw new Error(`Invalid correlation ID for ${label}.`);
  const body = operation.requestBody;
  if (response.ok && body && 'content' in body) {
    const input = body.content['application/json']?.schema;
    if (input)
      validate('$ref' in input ? input.$ref : input, canonicalInput(requestBody), `${label} input`);
  }
}

// Email and display name limits apply after DTO normalization. Keep passwords byte-for-byte.
function canonicalInput(body: unknown): unknown {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return body;
  return {
    ...body,
    ...('email' in body &&
      typeof body.email === 'string' && { email: body.email.trim().toLowerCase() }),
    ...('full_name' in body &&
      typeof body.full_name === 'string' && { full_name: body.full_name.trim() }),
  };
}

export function checkExamples(): number {
  let count = 0;
  function visit(node: unknown): void {
    if (!node || typeof node !== 'object') return;
    if (
      'schema' in node &&
      node.schema &&
      typeof node.schema === 'object' &&
      '$ref' in node.schema &&
      typeof node.schema.$ref === 'string'
    ) {
      const pointer = node.schema.$ref;
      const check = (sample: unknown): void => {
        validate(pointer, sample, `Example of ${pointer}`);
        count++;
      };
      if ('example' in node) check(node.example);
      if ('examples' in node && node.examples && typeof node.examples === 'object') {
        const entries: unknown[] = Object.values(node.examples);
        for (const entry of entries) {
          if (!entry || typeof entry !== 'object' || !('value' in entry))
            throw new Error(`Missing example value for ${pointer}.`);
          check(entry.value);
        }
      }
    }
    Object.values(node).forEach(visit);
  }
  visit(document);
  return count;
}
