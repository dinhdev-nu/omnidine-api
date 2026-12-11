import { IsIn, ValidateIf } from 'class-validator';
import { PaginationQueryDto } from 'src/infrastructure/http/dto/pagination-query.dto';
import { MEMBERSHIP_STATUSES } from '../membership.constants';
import type { MembershipStatus } from '../membership.constants';

export class ListStaffQueryDto extends PaginationQueryDto {
  @ValidateIf((_object: unknown, value: unknown): boolean => value !== undefined)
  @IsIn(MEMBERSHIP_STATUSES)
  declare status?: MembershipStatus;
}
