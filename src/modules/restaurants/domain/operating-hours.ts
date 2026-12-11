export interface HoursSlot {
  day: number;
  is_closed: boolean;
  open_time?: string;
  close_time?: string;
}

export const HOURS_TIME_PATTERN = /^(?:[01]\d|2[0-3]):[0-5]\d$/u;

export function isValidOperatingHours(value: unknown): value is HoursSlot[] {
  if (!Array.isArray(value) || value.length > 7) return false;
  const days = new Set<number>();
  for (const entry of value) {
    const slot: unknown = entry;
    if (
      typeof slot !== 'object' ||
      slot === null ||
      !('day' in slot) ||
      typeof slot.day !== 'number' ||
      !Number.isInteger(slot.day) ||
      slot.day < 0 ||
      slot.day > 6 ||
      days.has(slot.day) ||
      !('is_closed' in slot) ||
      typeof slot.is_closed !== 'boolean'
    )
      return false;
    days.add(slot.day);
    const openTime: unknown = 'open_time' in slot ? slot.open_time : undefined;
    const closeTime: unknown = 'close_time' in slot ? slot.close_time : undefined;
    if (
      (openTime !== undefined &&
        (typeof openTime !== 'string' || !HOURS_TIME_PATTERN.test(openTime))) ||
      (closeTime !== undefined &&
        (typeof closeTime !== 'string' || !HOURS_TIME_PATTERN.test(closeTime)))
    )
      return false;
    if (
      !slot.is_closed &&
      (typeof openTime !== 'string' || typeof closeTime !== 'string' || openTime >= closeTime)
    )
      return false;
  }
  return true;
}
