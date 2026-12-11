import { Transform } from 'class-transformer';
import { IsIn, IsString, ValidateIf } from 'class-validator';
import { PaginationQueryDto } from 'src/infrastructure/http/dto/pagination-query.dto';
import { CodePointLength } from 'src/infrastructure/validation/code-point-length';
import { USER_STATUSES } from 'src/modules/users/user.constants';
import type { UserStatus } from 'src/modules/users/user.constants';

export class ListAdminUsersQueryDto extends PaginationQueryDto {
  @ValidateIf((_object: unknown, value: unknown): boolean => value !== undefined)
  @IsIn(USER_STATUSES)
  declare status?: UserStatus;

  @ValidateIf((_object: unknown, value: unknown): boolean => value !== undefined)
  @Transform(({ value }: { value: unknown }): unknown =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @CodePointLength(0, 100)
  declare q?: string;
}
