import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsInt,
  IsNumber,
  IsString,
  Matches,
  Max,
  Min,
  ValidateBy,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { CodePointLength } from 'src/infrastructure/validation/code-point-length';
import { rateUnits } from 'src/modules/orders/domain/order-totals';
import { HOURS_TIME_PATTERN, isValidOperatingHours } from '../domain/operating-hours';
import type { HoursSlot } from '../domain/operating-hours';
import { RESTAURANT_LIMITS } from '../restaurant.constants';

class HoursSlotDto implements HoursSlot {
  @IsInt()
  @Min(0)
  @Max(6)
  declare day: number;

  @IsBoolean()
  declare is_closed: boolean;

  @ValidateIf((_object: unknown, value: unknown): boolean => value !== undefined)
  @IsString()
  @Matches(HOURS_TIME_PATTERN)
  declare open_time?: string;

  @ValidateIf((_object: unknown, value: unknown): boolean => value !== undefined)
  @IsString()
  @Matches(HOURS_TIME_PATTERN)
  declare close_time?: string;
}

function Rate(): PropertyDecorator {
  return ValidateBy({
    name: 'restaurantRate',
    validator: {
      validate: (value: unknown): boolean =>
        typeof value === 'number' && rateUnits(value) !== undefined,
      defaultMessage: (): string => 'Rate must be between 0 and 1 with at most six decimal places.',
    },
  });
}

export class UpdateRestaurantDto {
  @ValidateIf((_object: unknown, value: unknown): boolean => value !== undefined)
  @Transform(({ value }: { value: unknown }): unknown =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @CodePointLength(1, RESTAURANT_LIMITS.name)
  declare name?: string;

  @ValidateIf((_object: unknown, value: unknown): boolean => value !== undefined)
  @Transform(({ value }: { value: unknown }): unknown =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @CodePointLength(1, RESTAURANT_LIMITS.address)
  declare address?: string;

  @ValidateIf((_object: unknown, value: unknown): boolean => value !== undefined)
  @Transform(({ value }: { value: unknown }): unknown =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @CodePointLength(1, RESTAURANT_LIMITS.city)
  declare city?: string;

  @ValidateIf((_object: unknown, value: unknown): boolean => value !== undefined && value !== null)
  @IsString()
  @CodePointLength(0, RESTAURANT_LIMITS.phone)
  declare phone?: string | null;

  @ValidateIf((_object: unknown, value: unknown): boolean => value !== undefined && value !== null)
  @IsString()
  @CodePointLength(0, RESTAURANT_LIMITS.description)
  declare description?: string | null;

  @ValidateIf((_object: unknown, value: unknown): boolean => value !== undefined)
  @IsNumber({ allowNaN: false, allowInfinity: false })
  @Rate()
  declare tax_rate?: number;

  @ValidateIf((_object: unknown, value: unknown): boolean => value !== undefined)
  @IsNumber({ allowNaN: false, allowInfinity: false })
  @Rate()
  declare service_charge_rate?: number;

  @ValidateIf((_object: unknown, value: unknown): boolean => value !== undefined && value !== null)
  @IsArray()
  @ArrayMaxSize(7)
  @Type(() => HoursSlotDto)
  @ValidateNested({ each: true })
  @ValidateBy({
    name: 'operatingHours',
    validator: {
      validate: isValidOperatingHours,
      defaultMessage: (): string =>
        'Operating hours must have unique days and an opening time before closing time.',
    },
  })
  declare operating_hours?: HoursSlot[] | null;
}
