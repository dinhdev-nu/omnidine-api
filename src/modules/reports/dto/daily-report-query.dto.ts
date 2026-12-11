import { IsISO8601, Matches } from 'class-validator';

export class DailyReportQueryDto {
  @Matches(/^\d{4}-\d{2}-\d{2}$/u)
  @IsISO8601({ strict: true, strictSeparator: true })
  declare date: string;
}
