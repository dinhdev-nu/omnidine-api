import { Transform } from 'class-transformer';
import { IsISO8601, IsIn, IsMongoId, IsUUID, Matches, ValidateIf } from 'class-validator';
import { PaginationQueryDto } from 'src/infrastructure/http/dto/pagination-query.dto';
import { ORDER_STATUS, ORDER_TYPE } from '../order.constants';
import type { OrderStatus, OrderType } from '../order.constants';

export class ListOrdersQueryDto extends PaginationQueryDto {
  @ValidateIf((_object: unknown, value: unknown): boolean => value !== undefined)
  @IsIn(Object.values(ORDER_STATUS))
  declare status?: OrderStatus;

  @ValidateIf((_object: unknown, value: unknown): boolean => value !== undefined)
  @IsIn(Object.values(ORDER_TYPE))
  declare order_type?: OrderType;

  @ValidateIf((_object: unknown, value: unknown): boolean => value !== undefined)
  @Transform(({ value }: { value: unknown }): unknown =>
    typeof value === 'string' ? value.toLowerCase() : value,
  )
  @IsMongoId()
  declare table_id?: string;

  @ValidateIf((_object: unknown, value: unknown): boolean => value !== undefined)
  @Matches(/^\d{4}-\d{2}-\d{2}$/u)
  @IsISO8601({ strict: true, strictSeparator: true })
  declare date?: string;

  @ValidateIf((_object: unknown, value: unknown): boolean => value !== undefined)
  @Matches(/^\d{4}-\d{2}-\d{2}$/u)
  @IsISO8601({ strict: true, strictSeparator: true })
  declare cancelled_date?: string;

  @ValidateIf((_object: unknown, value: unknown): boolean => value !== undefined)
  @Transform(({ value }: { value: unknown }): unknown =>
    typeof value === 'string' ? value.toLowerCase() : value,
  )
  @IsUUID('4')
  declare request_id?: string;
}
