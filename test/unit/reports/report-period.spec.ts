import { reportPeriod } from 'src/modules/reports/domain/report-period';

describe('Business day for orders, payments and daily reports', () => {
  it('leaves optional list filters unbounded when the date is omitted', () => {
    expect(reportPeriod(undefined)).toBeUndefined();
  });

  it.each([
    ['2026-12-11', '2026-12-10T17:00:00.000Z', '2026-12-11T17:00:00.000Z'],
    ['2024-02-29', '2024-02-28T17:00:00.000Z', '2024-02-29T17:00:00.000Z'],
    ['2000-03-01', '2000-02-29T17:00:00.000Z', '2000-03-01T17:00:00.000Z'],
    ['2027-01-01', '2026-12-31T17:00:00.000Z', '2027-01-01T17:00:00.000Z'],
  ])('maps %s to its half-open UTC range', (date, start, end) => {
    const period = reportPeriod(date);
    expect(period?.start.toISOString()).toBe(start);
    expect(period?.end.toISOString()).toBe(end);
  });

  it.each([
    '',
    '2026-2-01',
    '2026-02-30',
    '1900-02-29',
    '2026-13-01',
    '2026-01-00',
    '2026-12-11T00:00:00Z',
  ])('rejects the invalid calendar date %s', (date) => expect(reportPeriod(date)).toBeUndefined());
});
