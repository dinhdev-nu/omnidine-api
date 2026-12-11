import { Transform } from 'class-transformer';
import { IsBoolean, ValidateIf } from 'class-validator';
import { PaginationQueryDto } from 'src/infrastructure/http/dto/pagination-query.dto';

export class ListCategoriesQueryDto extends PaginationQueryDto {
  @ValidateIf((_object: unknown, value: unknown): boolean => value !== undefined)
  @Transform(({ value }: { value: unknown }): unknown =>
    value === 'true' ? true : value === 'false' ? false : value,
  )
  @IsBoolean()
  declare is_active?: boolean;
}
