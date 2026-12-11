import { Transform } from 'class-transformer';
import { IsBoolean, IsIn, IsMongoId, IsString, ValidateIf } from 'class-validator';
import { PaginationQueryDto } from 'src/infrastructure/http/dto/pagination-query.dto';
import { CodePointLength } from 'src/infrastructure/validation/code-point-length';
import { MENU_ARCHIVED_FILTERS, MENU_LIMITS } from '../menu.constants';
import type { MenuArchivedFilter } from '../menu.constants';

export class ListMenuItemsQueryDto extends PaginationQueryDto {
  @ValidateIf((_object: unknown, value: unknown): boolean => value !== undefined)
  @IsMongoId()
  declare category_id?: string;

  @ValidateIf((_object: unknown, value: unknown): boolean => value !== undefined)
  @Transform(({ value }: { value: unknown }): unknown =>
    value === 'true' ? true : value === 'false' ? false : value,
  )
  @IsBoolean()
  declare is_available?: boolean;

  @ValidateIf((_object: unknown, value: unknown): boolean => value !== undefined)
  @IsString()
  @CodePointLength(0, MENU_LIMITS.query)
  declare q?: string;

  @IsIn(MENU_ARCHIVED_FILTERS)
  archived: MenuArchivedFilter = 'exclude';
}
