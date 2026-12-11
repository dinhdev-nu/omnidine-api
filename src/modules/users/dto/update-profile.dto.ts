import { Transform } from 'class-transformer';
import { IsString, ValidateIf } from 'class-validator';
import { CodePointLength } from 'src/infrastructure/validation/code-point-length';
import { USER_PROFILE_LIMITS } from '../user.constants';
export class UpdateProfileDto {
  @ValidateIf((_object: unknown, value: unknown): boolean => value !== undefined)
  @Transform(({ value }: { value: unknown }): unknown =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @CodePointLength(1, USER_PROFILE_LIMITS.fullName)
  declare full_name?: string;

  @ValidateIf((_object: unknown, value: unknown): boolean => value !== undefined && value !== null)
  @IsString()
  @CodePointLength(0, USER_PROFILE_LIMITS.phone)
  declare phone?: string | null;
}
