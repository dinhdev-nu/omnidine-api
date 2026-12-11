import { JSON_SCHEMA, load } from 'js-yaml';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const HTTP_METHODS = new Set(['get', 'post', 'put', 'patch', 'delete', 'head', 'options', 'trace']);
const SUCCESS_FIELDS = ['success', 'statusCode', 'message', 'data', 'correlationId', 'timestamp'];
const ERROR_FIELDS = [
  'success',
  'errorCode',
  'message',
  'details',
  'path',
  'correlationId',
  'timestamp',
];
const ERROR_CODES = [
  'VALIDATION_001',
  'VALIDATION_002',
  'AUTH_001',
  'AUTH_002',
  'AUTH_003',
  'AUTH_004',
  'AUTH_005',
  'AUTH_006',
  'RESOURCE_001',
  'CONFLICT_001',
  'RATELIMIT_001',
  'INTERNAL_001',
];

export interface OpenApiInvariantResult {
  paths: number;
  operations: number;
  schemas: number;
}

function ensure(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function record(value: unknown, label: string): Record<string, unknown> {
  ensure(isRecord(value), `${label} must be an object.`);
  return value;
}

function strings(value: unknown): value is string[] {
  return (
    Array.isArray(value) &&
    value.every((item: unknown) => typeof item === 'string' && item.trim().length > 0)
  );
}

function exactStrings(value: unknown, expected: readonly string[], label: string): void {
  ensure(strings(value), `${label} must be a list of nonempty strings.`);
  ensure(
    value.length === expected.length && expected.every((item) => value.includes(item)),
    `${label} has unexpected fields.`,
  );
}

function resolveReference(document: unknown, reference: unknown): Record<string, unknown> {
  ensure(
    typeof reference === 'string' && reference.startsWith('#/'),
    'Only local JSON Pointer references are supported.',
  );
  let pointer: string;
  try {
    pointer = decodeURIComponent(reference.slice(2));
  } catch {
    throw new Error('A reference contains an invalid URI fragment.');
  }
  let target: unknown = document;
  for (const part of pointer.split('/')) {
    ensure(!/~(?:[^01]|$)/.test(part), 'A reference contains an invalid JSON Pointer escape.');
    const key = part.replace(/~1/g, '/').replace(/~0/g, '~');
    ensure(
      isRecord(target) && Object.hasOwn(target, key),
      'An OpenAPI reference does not resolve.',
    );
    target = target[key];
  }
  return record(target, 'Reference target');
}

function resolved(document: unknown, value: unknown, label: string): Record<string, unknown> {
  const visited = new Set<string>();
  let result = record(value, label);
  while (Object.hasOwn(result, '$ref')) {
    ensure(
      typeof result.$ref === 'string' && !visited.has(result.$ref),
      'A reference alias is invalid or cyclic.',
    );
    visited.add(result.$ref);
    result = resolveReference(document, result.$ref);
  }
  return result;
}

function checkReferences(document: Record<string, unknown>): void {
  const pending: unknown[] = [document];
  const visited = new WeakSet<object>();
  while (pending.length) {
    const value = pending.pop();
    if (Array.isArray(value)) {
      if (visited.has(value)) continue;
      visited.add(value);
      value.forEach((child: unknown) => pending.push(child));
    } else if (isRecord(value)) {
      if (visited.has(value)) continue;
      visited.add(value);
      if (Object.hasOwn(value, '$ref')) resolveReference(document, value.$ref);
      pending.push(...Object.values(value));
    }
  }
}

function checkObjectSchema(
  schema: Record<string, unknown>,
  fields: string[],
  label: string,
): Record<string, unknown> {
  ensure(
    schema.type === 'object' && schema.additionalProperties === false,
    `${label} must be a closed object.`,
  );
  exactStrings(schema.required, fields, `${label}.required`);
  const properties = record(schema.properties, `${label}.properties`);
  exactStrings(Object.keys(properties), fields, `${label}.properties`);
  return properties;
}

function checkSecurity(
  value: unknown,
  schemes: Record<string, unknown>,
  allowAnonymousAlternative = false,
): void {
  ensure(Array.isArray(value), 'Operation security must be an array.');
  for (const requirement of value) {
    const entries = Object.entries(record(requirement, 'Security requirement'));
    ensure(
      entries.length > 0 || allowAnonymousAlternative,
      'An empty security requirement would allow anonymous access.',
    );
    for (const [name, scopes] of entries) {
      ensure(Object.hasOwn(schemes, name), 'An operation references an unknown security scheme.');
      ensure(
        Array.isArray(scopes) && scopes.length === 0,
        'Bearer/cookie security must have empty scopes.',
      );
    }
  }
}

function checkResponse(
  document: unknown,
  responseValue: unknown,
  status: string,
  probe: boolean,
): void {
  const response = resolved(document, responseValue, 'Response');
  const headers = record(response.headers, 'Response headers');
  const correlationHeader = record(headers['X-Correlation-ID'], 'X-Correlation-ID response header');
  const correlationSchema = record(correlationHeader.schema, 'Correlation header schema');
  ensure(
    correlationSchema.type === 'string' && correlationSchema.maxLength === 128,
    'Correlation header must be a string of at most 128 characters.',
  );
  const content = record(response.content, 'Response content');
  const json = record(content['application/json'], 'JSON response');
  const schema = resolved(document, json.schema, 'JSON response schema');
  if (probe) {
    checkObjectSchema(schema, ['status', 'timestamp'], 'Probe response');
    return;
  }
  if (status.startsWith('2')) {
    const properties = checkObjectSchema(schema, SUCCESS_FIELDS, 'Success envelope');
    const success = record(properties.success, 'Success flag');
    ensure(
      Array.isArray(success.enum) && success.enum.length === 1 && success.enum[0] === true,
      'Success flag must be true.',
    );
    const code = record(properties.statusCode, 'Success statusCode');
    ensure(
      Array.isArray(code.enum) && code.enum.length === 1 && code.enum[0] === Number(status),
      'Envelope statusCode must match its HTTP response.',
    );
    const data = record(properties.data, 'Success data');
    ensure(
      Object.keys(data).length > 0 && !(data.type === 'object' && !isRecord(data.properties)),
      'Success data must have a concrete schema.',
    );
  } else {
    checkObjectSchema(schema, ERROR_FIELDS, 'Error envelope');
    if (status === '429') {
      const retryAfter = record(headers['Retry-After'], 'Retry-After header');
      const retrySchema = record(retryAfter.schema, 'Retry-After schema');
      ensure(
        retrySchema.type === 'integer' && retrySchema.minimum === 1,
        '429 must include positive Retry-After seconds.',
      );
    }
  }
}

/** Checks project invariants and local references; this is not a complete OpenAPI validator. */
export function validateOpenApiDocument(input: unknown): OpenApiInvariantResult {
  const document = record(input, 'OpenAPI document');
  ensure(document.openapi === '3.0.3', 'OpenAPI version must be 3.0.3.');
  const info = record(document.info, 'OpenAPI info');
  ensure(
    typeof info.title === 'string' && typeof info.version === 'string',
    'OpenAPI title/version are required.',
  );
  const paths = record(document.paths, 'OpenAPI paths');
  ensure(Object.keys(paths).length > 0, 'OpenAPI paths cannot be empty.');
  const components = record(document.components, 'OpenAPI components');
  const schemas = record(components.schemas, 'OpenAPI schemas');
  for (const name of [
    'ObjectId',
    'UUID',
    'Version',
    'User',
    'Restaurant',
    'MenuItem',
    'Table',
    'Order',
    'Payment',
    'Error',
    'ErrorDetails',
    'Probe',
  ]) {
    record(schemas[name], `Required schema ${name}`);
  }
  const schemes = record(components.securitySchemes, 'Security schemes');
  const bearer = record(schemes.BearerAuth, 'BearerAuth');
  ensure(
    bearer.type === 'http' && bearer.scheme === 'bearer' && bearer.bearerFormat === 'JWT',
    'BearerAuth must use JWT bearer authentication.',
  );
  const cookie = record(schemes.RefreshCookie, 'RefreshCookie');
  ensure(
    cookie.type === 'apiKey' && cookie.in === 'cookie' && cookie.name === 'omnidine_refresh_token',
    'RefreshCookie must use the specified HttpOnly session cookie name.',
  );
  checkSecurity(document.security, schemes);
  ensure(
    Array.isArray(document.security) &&
      document.security.length === 1 &&
      isRecord(document.security[0]) &&
      Object.hasOwn(document.security[0], 'BearerAuth'),
    'Default security must require BearerAuth.',
  );
  const errorProperties = checkObjectSchema(
    record(schemas.Error, 'Error schema'),
    ERROR_FIELDS,
    'Error schema',
  );
  const errorCodes = record(errorProperties.errorCode, 'Error codes');
  exactStrings(errorCodes.enum, ERROR_CODES, 'Canonical error codes');
  const errorFlag = record(errorProperties.success, 'Error success flag');
  ensure(
    Array.isArray(errorFlag.enum) && errorFlag.enum.length === 1 && errorFlag.enum[0] === false,
    'Error success flag must be false.',
  );
  const probeProperties = checkObjectSchema(
    record(schemas.Probe, 'Probe schema'),
    ['status', 'timestamp'],
    'Probe schema',
  );
  exactStrings(
    record(probeProperties.status, 'Probe status').enum,
    ['ok', 'unavailable'],
    'Probe statuses',
  );
  ensure(
    record(probeProperties.timestamp, 'Probe timestamp').format === 'date-time',
    'Probe timestamp must be a date-time.',
  );
  checkReferences(document);

  const operationIds = new Set<string>();
  for (const [path, item] of Object.entries(paths)) {
    ensure(path.startsWith('/'), 'API paths must start with a slash.');
    let pathOperations = 0;
    for (const [method, value] of Object.entries(record(item, 'Path item'))) {
      if (!HTTP_METHODS.has(method)) continue;
      pathOperations += 1;
      const operation = record(value, 'Operation');
      ensure(
        typeof operation.operationId === 'string' && operation.operationId.trim().length > 0,
        'Each operation needs an operationId.',
      );
      ensure(!operationIds.has(operation.operationId), 'Operation IDs must be unique.');
      operationIds.add(operation.operationId);
      ensure(
        strings(operation['x-requirements']) && operation['x-requirements'].length > 0,
        'Every operation needs nonempty requirement traceability.',
      );
      checkSecurity(
        operation.security ?? document.security,
        schemes,
        path === '/auths/logout' && method === 'post',
      );
      const responses = record(operation.responses, 'Operation responses');
      ensure(
        Object.keys(responses).some((status) => /^2[0-9]{2}$/.test(status)),
        'Every operation needs a successful HTTP response.',
      );
      const probe = path === '/health' || path === '/health/ready';
      for (const [status, response] of Object.entries(responses)) {
        ensure(/^[1-5][0-9]{2}$/.test(status), 'Response codes must be explicit HTTP statuses.');
        checkResponse(document, response, status, probe);
      }
    }
    ensure(pathOperations > 0, 'Every API path must contain an HTTP operation.');
  }
  for (const path of ['/health', '/health/ready']) {
    const operation = record(record(paths[path], 'Probe path').get, 'Probe GET');
    ensure(
      Array.isArray(operation.security) && operation.security.length === 0,
      'Probes must be public.',
    );
    const responses = record(operation.responses, 'Probe responses');
    ensure(Object.hasOwn(responses, '200'), 'Probes must declare HTTP 200.');
    if (path === '/health/ready')
      ensure(Object.hasOwn(responses, '503'), 'Readiness must declare HTTP 503.');
  }
  for (const path of ['/auths/refresh-token', '/auths/logout']) {
    const operation = record(record(paths[path], 'Cookie auth path').post, 'Cookie auth POST');
    const security = operation.security;
    ensure(Array.isArray(security), 'Cookie auth security must be explicit.');
    ensure(
      security.some(
        (requirement: unknown) =>
          isRecord(requirement) &&
          Object.keys(requirement).length === 1 &&
          Object.hasOwn(requirement, 'RefreshCookie'),
      ),
      'Refresh/logout must declare RefreshCookie.',
    );
    if (path === '/auths/refresh-token') {
      ensure(security.length === 1, 'Refresh must require a cookie.');
    } else {
      ensure(
        security.length === 2 &&
          security.some(
            (requirement: unknown) =>
              isRecord(requirement) && Object.keys(requirement).length === 0,
          ),
        'Logout must also allow an absent or invalid cookie for idempotent cleanup.',
      );
    }
  }
  return {
    paths: Object.keys(paths).length,
    operations: operationIds.size,
    schemas: Object.keys(schemas).length,
  };
}

export function validatePackagedOpenApi(): OpenApiInvariantResult {
  const repository = resolve(__dirname, '..');
  const packaged = readFileSync(resolve(repository, 'src/infrastructure/http/openapi.yaml'));
  const canonicalPath = resolve(repository, '../docs/openapi.yaml');
  const hasCanonical = existsSync(canonicalPath);
  if (hasCanonical)
    ensure(
      packaged.equals(readFileSync(canonicalPath)),
      'Packaged OpenAPI differs from the canonical specification.',
    );
  const document: unknown = load(packaged.toString('utf8'), { schema: JSON_SCHEMA });
  const result = validateOpenApiDocument(document);
  console.log(
    `OpenAPI project invariants passed: ${result.paths} paths, ${result.operations} operations, ${result.schemas} schemas; canonical comparison ${hasCanonical ? 'matched' : 'unavailable in this checkout'}.`,
  );
  return result;
}

if (require.main === module) {
  try {
    validatePackagedOpenApi();
  } catch (error: unknown) {
    console.error(error instanceof Error ? error.message : 'OpenAPI invariant check failed.');
    process.exitCode = 1;
  }
}
