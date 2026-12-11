import type { RestaurantRecord } from 'src/modules/restaurants/persistence/restaurant.schema';
import type { UserRecord } from 'src/modules/users/persistence/user.schema';
import type { MembershipStatus } from './membership.constants';
import type { MembershipRecord } from './persistence/membership.schema';

export interface UserSummaryResponse {
  id: string;
  email: string;
  full_name: string;
}

export interface MembershipResponse {
  id: string;
  restaurant_id: string;
  user_id: string;
  user: UserSummaryResponse;
  status: MembershipStatus;
  version: number;
  invited_at: string;
  accepted_at: string | null;
  responded_at: string | null;
  status_changed_by_user_id: string | null;
  created_at: string;
  updated_at: string;
}

export interface InvitationResponse {
  membership: MembershipResponse;
  restaurant: { id: string; name: string; slug: string };
  inviter: UserSummaryResponse;
}

export interface MembershipPageResponse {
  data: MembershipResponse[];
  pagination: { page: number; limit: number; total: number; total_pages: number };
}

export interface InvitationPageResponse {
  data: InvitationResponse[];
  pagination: MembershipPageResponse['pagination'];
}

function toUserSummary(user: UserRecord): UserSummaryResponse {
  return { id: user._id.toHexString(), email: user.email, full_name: user.full_name };
}

export function toMembershipResponse(
  membership: MembershipRecord,
  user: UserRecord,
): MembershipResponse {
  return {
    id: membership._id.toHexString(),
    restaurant_id: membership.restaurant_id.toHexString(),
    user_id: membership.user_id.toHexString(),
    user: toUserSummary(user),
    status: membership.status,
    version: membership.__v,
    invited_at: membership.invited_at.toISOString(),
    accepted_at: membership.accepted_at?.toISOString() ?? null,
    responded_at: membership.responded_at?.toISOString() ?? null,
    status_changed_by_user_id: membership.status_changed_by_user_id?.toHexString() ?? null,
    created_at: membership.created_at.toISOString(),
    updated_at: membership.updated_at.toISOString(),
  };
}

export function toInvitationResponse(
  membership: MembershipRecord,
  restaurant: RestaurantRecord,
  user: UserRecord,
  inviter: UserRecord,
): InvitationResponse {
  return {
    membership: toMembershipResponse(membership, user),
    restaurant: {
      id: restaurant._id.toHexString(),
      name: restaurant.name,
      slug: restaurant.slug,
    },
    inviter: toUserSummary(inviter),
  };
}
