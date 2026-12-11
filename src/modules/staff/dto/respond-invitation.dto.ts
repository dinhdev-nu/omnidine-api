import { IsIn, IsInt, Max, Min } from 'class-validator';
import { INVITATION_ACTIONS } from '../membership.constants';
import type { InvitationAction } from '../membership.constants';

export class RespondInvitationDto {
  @IsIn(INVITATION_ACTIONS)
  declare action: InvitationAction;

  @IsInt()
  @Min(0)
  @Max(Number.MAX_SAFE_INTEGER)
  declare expected_version: number;
}
