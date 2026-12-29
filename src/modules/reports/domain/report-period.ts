const DAY_MS = 86_400_000;
const MAX_REPORT_DAYS = 31;

export interface ReportPeriod {
  start: Date;
  end: Date;
}

export function reportPeriod(date: string | undefined): ReportPeriod | undefined {
  if (date === undefined || !/^\d{4}-\d{2}-\d{2}$/u.test(date)) return undefined;
  const calendarDay = new Date(`${date}T00:00:00.000Z`);
  if (!Number.isFinite(calendarDay.getTime()) || calendarDay.toISOString().slice(0, 10) !== date)
    return undefined;
  // The business day uses the fixed UTC+07:00 offset, without daylight saving.
  const start = new Date(calendarDay.getTime() - 7 * 60 * 60 * 1000);
  return { start, end: new Date(start.getTime() + DAY_MS) };
}

export function reportRange(from: string, to: string) {
  const first = reportPeriod(from);
  const last = reportPeriod(to);
  if (!first || !last) return undefined;
  const length = (last.end.getTime() - first.start.getTime()) / DAY_MS;
  if (length < 1 || length > MAX_REPORT_DAYS) return undefined;
  // Enumerate calendar labels in UTC, independently of the host timezone.
  const day = Date.parse(from + 'T00:00:00.000Z');
  const dates = Array.from({ length }, (_, i) =>
    new Date(day + i * DAY_MS).toISOString().slice(0, 10),
  );
  return { start: first.start, end: last.end, dates };
}
