export type OrderingReason =
  | 'unpublished'
  | 'suspended'
  | 'owner_closed'
  | 'table_inactive'
  | 'table_busy'
  | 'no_saleable_items';

export interface OrderingResult {
  can_order: boolean;
  reason: OrderingReason | null;
}

export interface ReceivingPolicyInput {
  channel: 'pos' | 'qr';
  isPublished: boolean;
  acceptsOrders: boolean;
  platformStatus: 'active' | 'suspended';
  hasSaleableItems: boolean;
  table?: { isActive: boolean; isAvailable: boolean };
}

// Callers resolve scope and reject archived restaurants before evaluating orderability.
export function evaluateReceiving(input: ReceivingPolicyInput): OrderingResult {
  let reason: OrderingReason | null = null;
  if (input.channel === 'qr' && !input.isPublished) reason = 'unpublished';
  else if (input.platformStatus === 'suspended') reason = 'suspended';
  else if (!input.acceptsOrders) reason = 'owner_closed';
  else if (input.table && !input.table.isActive) reason = 'table_inactive';
  else if (input.table && !input.table.isAvailable) reason = 'table_busy';
  else if (!input.hasSaleableItems) reason = 'no_saleable_items';
  return { can_order: reason === null, reason };
}
