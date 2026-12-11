import { ValidationPipe } from '@nestjs/common';
import type { ArgumentMetadata } from '@nestjs/common';
import type { ValidationError } from 'class-validator';
import { ERROR_CODES } from '../constants/error-codes';
import { ApiException } from '../exceptions/api.exception';

function fieldErrors(errors: ValidationError[], parent = ''): [string, string[]][] {
  return errors.flatMap((error) => {
    const property = error.property || '$';
    const path = parent ? `${parent}.${property}` : property;
    const safePath = /^[A-Za-z0-9_.[\]-]{1,200}$/.test(path) ? path : '$';
    const constraints = Object.keys(error.constraints ?? {});
    const current: [string, string[]][] = constraints.length
      ? [[safePath, constraints.map((constraint) => `Invalid value (${constraint}).`)]]
      : [];
    return [...current, ...fieldErrors(error.children ?? [], path)];
  });
}

function rejectReservedKeys(input: unknown): void {
  const pending: unknown[] = [input];
  const visited = new WeakSet<object>();
  while (pending.length) {
    const value = pending.pop();
    if (typeof value !== 'object' || value === null || visited.has(value)) continue;
    visited.add(value);
    for (const key of Object.keys(value)) {
      // Nest/class-transformer silently remove these keys before whitelist validation.
      if (key === '__proto__' || key === 'constructor' || key === 'prototype') {
        throw new ApiException(400, ERROR_CODES.VALIDATION, 'Invalid request payload.', {
          reason: 'INVALID_PAYLOAD',
        });
      }
      const child: unknown = Reflect.get(value, key);
      pending.push(child);
    }
  }
}

class StrictValidationPipe extends ValidationPipe {
  override async transform(value: unknown, metadata: ArgumentMetadata): Promise<unknown> {
    rejectReservedKeys(value);
    return super.transform(value, metadata);
  }
}

export function createValidationPipe(): ValidationPipe {
  return new StrictValidationPipe({
    transform: true,
    transformOptions: { enableImplicitConversion: false },
    whitelist: true,
    forbidNonWhitelisted: true,
    forbidUnknownValues: true,
    validationError: { target: false, value: false },
    exceptionFactory: (errors: ValidationError[]) =>
      new ApiException(400, ERROR_CODES.VALIDATION, 'Invalid request payload.', {
        reason: 'INVALID_PAYLOAD',
        field_errors: Object.fromEntries(fieldErrors(errors)),
      }),
  });
}
