import { randomBytes } from 'node:crypto';
import { BUSINESS_TIMEZONE } from 'src/config/business.constants';

const orderDate = new Intl.DateTimeFormat('en', {
  timeZone: BUSINESS_TIMEZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

export function orderNumber(now: Date): string {
  const parts = orderDate.formatToParts(now);
  const year = parts.find((part) => part.type === 'year')?.value;
  const month = parts.find((part) => part.type === 'month')?.value;
  const day = parts.find((part) => part.type === 'day')?.value;
  if (!year || !month || !day) throw new Error('The business date is unavailable.');
  return `ORD-${year}${month}${day}-${randomBytes(5).toString('hex').toUpperCase()}`;
}
