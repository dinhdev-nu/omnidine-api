import { Transform } from 'class-transformer';
import { IsString, Matches, ValidateIf } from 'class-validator';
import { CodePointLength } from 'src/infrastructure/validation/code-point-length';
import { RESTAURANT_LIMITS, RESTAURANT_SLUG_PATTERN } from '../restaurant.constants';

export class CreateRestaurantDto {
  @Transform(({ value }: { value: unknown }): unknown =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @CodePointLength(1, RESTAURANT_LIMITS.name)
  declare name: string;

  @IsString()
  @CodePointLength(RESTAURANT_LIMITS.slugMin, RESTAURANT_LIMITS.slugMax)
  @Matches(RESTAURANT_SLUG_PATTERN)
  declare slug: string;

  @Transform(({ value }: { value: unknown }): unknown =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @CodePointLength(1, RESTAURANT_LIMITS.address)
  declare address: string;

  @Transform(({ value }: { value: unknown }): unknown =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @CodePointLength(1, RESTAURANT_LIMITS.city)
  declare city: string;

  @ValidateIf((_object: unknown, value: unknown): boolean => value !== undefined && value !== null)
  @IsString()
  @CodePointLength(0, RESTAURANT_LIMITS.phone)
  declare phone?: string | null;

  @ValidateIf((_object: unknown, value: unknown): boolean => value !== undefined && value !== null)
  @IsString()
  @CodePointLength(0, RESTAURANT_LIMITS.description)
  declare description?: string | null;
}
