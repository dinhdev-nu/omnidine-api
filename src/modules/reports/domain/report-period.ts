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
  return { start, end: new Date(start.getTime() + 24 * 60 * 60 * 1000) };
}
