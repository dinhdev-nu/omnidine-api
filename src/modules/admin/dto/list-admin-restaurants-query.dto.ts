import { Transform } from 'class-transformer';
import { IsIn, IsMongoId, IsString, ValidateIf } from 'class-validator';
import { PaginationQueryDto } from 'src/infrastructure/http/dto/pagination-query.dto';
import { CodePointLength } from 'src/infrastructure/validation/code-point-length';
import { PLATFORM_STATUSES } from 'src/modules/restaurants/restaurant.constants';
import type { PlatformStatus } from 'src/modules/restaurants/restaurant.constants';

export class ListAdminRestaurantsQueryDto extends PaginationQueryDto {
  @ValidateIf((_object: unknown, value: unknown): boolean => value !== undefined)
  @IsIn(PLATFORM_STATUSES)
  declare platform_status?: PlatformStatus;

  @ValidateIf((_object: unknown, value: unknown): boolean => value !== undefined)
  @IsMongoId()
  declare owner_id?: string;

  @ValidateIf((_object: unknown, value: unknown): boolean => value !== undefined)
  @Transform(({ value }: { value: unknown }): unknown =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @CodePointLength(0, 100)
  declare q?: string;
}
