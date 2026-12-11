import { evaluateReceiving } from 'src/modules/restaurants/domain/receiving-policy';
import type { ReceivingPolicyInput } from 'src/modules/restaurants/domain/receiving-policy';

const ready: ReceivingPolicyInput = {
  channel: 'qr',
  isPublished: true,
  acceptsOrders: true,
  platformStatus: 'active',
  hasSaleableItems: true,
};

describe('Restaurant receiving policy', () => {
  it('allows unpublished POS sales and requires publication for QR', () => {
    expect(evaluateReceiving({ ...ready, channel: 'pos', isPublished: false })).toEqual({
      can_order: true,
      reason: null,
    });
    expect(evaluateReceiving({ ...ready, isPublished: false })).toEqual({
      can_order: false,
      reason: 'unpublished',
    });
  });

  it.each([
    [{ platformStatus: 'suspended' }, 'suspended'],
    [{ acceptsOrders: false }, 'owner_closed'],
    [{ table: { isActive: false, isAvailable: true } }, 'table_inactive'],
    [{ table: { isActive: true, isAvailable: false } }, 'table_busy'],
    [{ hasSaleableItems: false }, 'no_saleable_items'],
  ] as const)('rejects %j with %s', (changes, reason) => {
    expect(evaluateReceiving({ ...ready, ...changes })).toEqual({ can_order: false, reason });
  });

  it('separates restaurant readiness from table readiness without changing facts', () => {
    const input = { ...ready, table: { isActive: true, isAvailable: false } };
    expect(evaluateReceiving(ready)).toEqual({ can_order: true, reason: null });
    expect(evaluateReceiving(input)).toEqual({ can_order: false, reason: 'table_busy' });
    expect(input).toEqual({ ...ready, table: { isActive: true, isAvailable: false } });
  });

  it('keeps simultaneous failures deterministic', () => {
    expect(
      evaluateReceiving({ ...ready, platformStatus: 'suspended', acceptsOrders: false }),
    ).toEqual({ can_order: false, reason: 'suspended' });
  });
});
