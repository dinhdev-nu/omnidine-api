import { Transform } from 'class-transformer';
import { IsInt, IsString, Max, Min, ValidateIf } from 'class-validator';
import { CodePointLength } from 'src/infrastructure/validation/code-point-length';
import { TABLE_LIMITS } from '../table.constants';

export class UpdateTableDto {
  @ValidateIf((_object: unknown, value: unknown): boolean => value !== undefined)
  @Transform(({ value }: { value: unknown }): unknown =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @CodePointLength(1, TABLE_LIMITS.number)
  declare table_number?: string;

  @ValidateIf((_object: unknown, value: unknown): boolean => value !== undefined && value !== null)
  @IsString()
  @CodePointLength(0, TABLE_LIMITS.name)
  declare name?: string | null;

  @ValidateIf((_object: unknown, value: unknown): boolean => value !== undefined)
  @IsInt()
  @Min(1)
  @Max(TABLE_LIMITS.capacity)
  declare capacity?: number;

  @ValidateIf((_object: unknown, value: unknown): boolean => value !== undefined && value !== null)
  @IsString()
  @CodePointLength(0, TABLE_LIMITS.notes)
  declare notes?: string | null;
}
