export const MEMBERSHIP_STATUSES = ['pending', 'active', 'inactive', 'declined'] as const;
export type MembershipStatus = (typeof MEMBERSHIP_STATUSES)[number];

export const INVITATION_ACTIONS = ['accept', 'decline'] as const;
export type InvitationAction = (typeof INVITATION_ACTIONS)[number];

export const OWNER_MEMBERSHIP_STATUSES = ['active', 'inactive'] as const;
export type OwnerMembershipStatus = (typeof OWNER_MEMBERSHIP_STATUSES)[number];
