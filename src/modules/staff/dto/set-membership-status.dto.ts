import { IsIn, IsInt, Max, Min } from 'class-validator';
import { OWNER_MEMBERSHIP_STATUSES } from '../membership.constants';
import type { OwnerMembershipStatus } from '../membership.constants';

export class SetMembershipStatusDto {
  @IsIn(OWNER_MEMBERSHIP_STATUSES)
  declare status: OwnerMembershipStatus;

  @IsInt()
  @Min(0)
  @Max(Number.MAX_SAFE_INTEGER)
  declare expected_version: number;
}
