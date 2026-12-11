import type { Types } from 'mongoose';

/** Scalar conversions shared by explicit, field-selecting response mappers. */
export function responseId(value: Types.ObjectId | string): string {
  return value.toString();
}

export function responseDate(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : value;
}

export function nullableResponseDate(
  value: Date | string | null,
): string | null {
  return value === null ? null : responseDate(value);
}

/** Separate response contracts from previous cache payloads during deployment. */
export function responseCacheKey(key: string): string {
  return `response:v2:${key}`;
}
