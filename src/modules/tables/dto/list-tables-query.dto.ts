import { Transform } from 'class-transformer';
import { IsBoolean, IsIn, ValidateIf } from 'class-validator';
import { PaginationQueryDto } from 'src/infrastructure/http/dto/pagination-query.dto';
import { TABLE_STATUSES } from '../table.constants';
import type { TableStatus } from '../table.constants';

export class ListTablesQueryDto extends PaginationQueryDto {
  @ValidateIf((_object: unknown, value: unknown): boolean => value !== undefined)
  @Transform(({ value }: { value: unknown }): unknown =>
    value === 'true' ? true : value === 'false' ? false : value,
  )
  @IsBoolean()
  declare is_active?: boolean;

  @ValidateIf((_object: unknown, value: unknown): boolean => value !== undefined)
  @IsIn(TABLE_STATUSES)
  declare status?: TableStatus;
}
