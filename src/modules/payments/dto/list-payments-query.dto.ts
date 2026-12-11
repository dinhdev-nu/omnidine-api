import { Transform } from 'class-transformer';
import { IsISO8601, IsIn, IsMongoId, Matches, ValidateIf } from 'class-validator';
import { PaginationQueryDto } from 'src/infrastructure/http/dto/pagination-query.dto';
import { PAYMENT_METHOD } from '../payment.constants';
import type { PaymentMethod } from '../payment.constants';

export class ListPaymentsQueryDto extends PaginationQueryDto {
  @ValidateIf((_object: unknown, value: unknown): boolean => value !== undefined)
  @Transform(({ value }: { value: unknown }): unknown =>
    typeof value === 'string' ? value.toLowerCase() : value,
  )
  @IsMongoId()
  declare order_id?: string;

  @ValidateIf((_object: unknown, value: unknown): boolean => value !== undefined)
  @Matches(/^\d{4}-\d{2}-\d{2}$/u)
  @IsISO8601({ strict: true, strictSeparator: true })
  declare date?: string;

  @ValidateIf((_object: unknown, value: unknown): boolean => value !== undefined)
  @IsIn(Object.values(PAYMENT_METHOD))
  declare method?: PaymentMethod;
}
