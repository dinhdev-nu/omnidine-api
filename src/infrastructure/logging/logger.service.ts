import { Injectable } from '@nestjs/common';
import type { LoggerService as NestLoggerService } from '@nestjs/common';
import { AppConfigService } from 'src/config/config.service';

const REDACTED = '[REDACTED]';
const SENSITIVE_KEY =
  /password|secret|token|authorization|cookie|otp|grant|hash|credential|api.?key|connection.?string|mongo.?uri|smtp.?user/i;
const PAYLOAD_KEY = /^(?:body|payload|request|response|headers|job|document|data)$/i;
const LEVELS: Readonly<Record<string, number>> = {
  fatal: 0,
  error: 0,
  warn: 1,
  info: 2,
  log: 2,
  debug: 3,
  verbose: 4,
};

function sanitizeText(value: string): string {
  return value
    .replace(/\b(?:mongodb(?:\+srv)?|redis(?:s)?):\/\/[^\s"'<>]+/giu, REDACTED)
    .replace(/\b(?:Bearer|Basic)\s+[^\s,;"']+/giu, REDACTED)
    .replace(/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/gu, REDACTED)
    .replace(/\bSG\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/gu, REDACTED)
    .replace(
      /\b(password|secret|token|authorization|cookie|otp|grant|api[_-]?key)\s*[:=]\s*[^\s,;]+/giu,
      '$1=[REDACTED]',
    )
    .replace(/([/?][^\s?#]*)\?[^\s]*/gu, '$1')
    .slice(0, 2_000);
}

function redact(value: unknown, seen = new WeakSet<object>(), depth = 0): unknown {
  if (depth > 8) return '[TRUNCATED]';
  if (value === null || typeof value === 'boolean') return value;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'string') return sanitizeText(value);
  if (typeof value === 'bigint') return value.toString();
  if (value instanceof Error) return { name: value.name, message: 'Operation failed' };
  if (typeof value !== 'object') return undefined;
  if (seen.has(value)) return '[CIRCULAR]';
  seen.add(value);
  if (Array.isArray(value))
    return value.slice(0, 100).map((item: unknown) => redact(item, seen, depth + 1));
  const result: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value).slice(0, 100)) {
    result[key] =
      SENSITIVE_KEY.test(key) || PAYLOAD_KEY.test(key) ? REDACTED : redact(item, seen, depth + 1);
  }
  return result;
}

@Injectable()
export class AppLoggerService implements NestLoggerService {
  constructor(private readonly config: AppConfigService) {}

  log(message: unknown, ...optionalParams: unknown[]): void {
    this.write('info', message, optionalParams);
  }

  error(message: unknown, ...optionalParams: unknown[]): void {
    this.write('error', message, optionalParams);
  }

  warn(message: unknown, ...optionalParams: unknown[]): void {
    this.write('warn', message, optionalParams);
  }

  debug(message: unknown, ...optionalParams: unknown[]): void {
    this.write('debug', message, optionalParams);
  }

  verbose(message: unknown, ...optionalParams: unknown[]): void {
    this.write('verbose', message, optionalParams);
  }

  fatal(message: unknown, ...optionalParams: unknown[]): void {
    this.write('fatal', message, optionalParams);
  }

  private write(level: string, message: unknown, optionalParams: readonly unknown[]): void {
    if ((LEVELS[level] ?? 2) > (LEVELS[this.config.log.level] ?? 2)) return;
    const metadata: Record<string, unknown> = {};
    let context: string | undefined;
    for (const parameter of optionalParams) {
      if (typeof parameter === 'string' && /^[\w .:-]{1,100}$/u.test(parameter)) {
        context = parameter;
      } else if (typeof parameter === 'object' && parameter !== null && !Array.isArray(parameter)) {
        if (parameter instanceof Error) {
          metadata.error = parameter;
        } else {
          Object.assign(metadata, parameter);
        }
      }
    }
    const correlationId = metadata.correlationId;
    const record = {
      timestamp: new Date().toISOString(),
      level,
      message: typeof message === 'string' ? sanitizeText(message) : 'Structured log event',
      ...(context ? { context } : {}),
      ...(typeof correlationId === 'string' && /^[A-Za-z0-9._:-]{1,128}$/u.test(correlationId)
        ? { correlationId }
        : {}),
      metadata: redact({
        ...metadata,
        ...(typeof message === 'string' ? {} : { event: message }),
      }),
    };
    process.stdout.write(`${JSON.stringify(record)}\n`);
  }
}
