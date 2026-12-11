import { Transform } from 'class-transformer';
import { IsIn, IsString } from 'class-validator';
import { CodePointLength } from 'src/infrastructure/validation/code-point-length';
import { PLATFORM_STATUSES } from 'src/modules/restaurants/restaurant.constants';
import type { PlatformStatus } from 'src/modules/restaurants/restaurant.constants';

export class SetRestaurantStatusDto {
  @IsIn(PLATFORM_STATUSES)
  declare status: PlatformStatus;

  @Transform(({ value }: { value: unknown }): unknown =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @CodePointLength(1, 500)
  declare reason: string;
}
