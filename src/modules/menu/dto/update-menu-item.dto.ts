import { Transform } from 'class-transformer';
import { IsBoolean, IsInt, IsMongoId, IsString, Max, Min, ValidateIf } from 'class-validator';
import { CodePointLength } from 'src/infrastructure/validation/code-point-length';
import { MENU_LIMITS } from '../menu.constants';

export class UpdateMenuItemDto {
  @ValidateIf((_object: unknown, value: unknown): boolean => value !== undefined)
  @IsMongoId()
  declare category_id?: string;

  @ValidateIf((_object: unknown, value: unknown): boolean => value !== undefined)
  @Transform(({ value }: { value: unknown }): unknown =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @CodePointLength(1, MENU_LIMITS.itemName)
  declare name?: string;

  @ValidateIf((_object: unknown, value: unknown): boolean => value !== undefined && value !== null)
  @IsString()
  @CodePointLength(0, MENU_LIMITS.description)
  declare description?: string | null;

  @ValidateIf((_object: unknown, value: unknown): boolean => value !== undefined)
  @IsInt()
  @Min(1)
  @Max(Number.MAX_SAFE_INTEGER)
  declare base_price?: number;

  @ValidateIf((_object: unknown, value: unknown): boolean => value !== undefined)
  @IsInt()
  @Min(0)
  @Max(MENU_LIMITS.sortOrder)
  declare sort_order?: number;

  @ValidateIf((_object: unknown, value: unknown): boolean => value !== undefined)
  @IsBoolean()
  declare is_available?: boolean;
}
