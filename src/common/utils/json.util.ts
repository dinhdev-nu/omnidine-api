import type { JsonSerialized } from '../types/json-serialized.type';

/** Match the HTTP/cache JSON representation, including nested IDs, dates and omitted undefined fields. */
export function toJsonValue<T extends object>(value: T): JsonSerialized<T> {
  return JSON.parse(JSON.stringify(value)) as JsonSerialized<T>;
}
