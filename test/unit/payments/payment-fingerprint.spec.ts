import { fingerprintPayment } from 'src/modules/payments/domain/payment-fingerprint';
import type { PaymentFingerprintInput } from 'src/modules/payments/domain/payment-fingerprint';

const input = {
  actorId: '664f1a2b3c4d5e6f7a8b9001',
  restaurantId: '664f1a2b3c4d5e6f7a8b9002',
  orderId: '664f1a2b3c4d5e6f7a8b9003',
  method: 'cash',
  cashTendered: 200_000,
  expectedVersion: 3,
  expectedTotal: 100_000,
} satisfies PaymentFingerprintInput;

describe('Checkout fingerprints', () => {
  it('normalizes ID casing and omitted nullable notes without mutating the input', () => {
    const original = JSON.stringify(input);
    const digest = fingerprintPayment(input);
    expect(digest).toMatch(/^[a-f\d]{64}$/u);
    expect(
      fingerprintPayment({
        ...input,
        actorId: input.actorId.toUpperCase(),
        restaurantId: input.restaurantId.toUpperCase(),
        orderId: input.orderId.toUpperCase(),
        notes: null,
      }),
    ).toBe(digest);
    expect(JSON.stringify(input)).toBe(original);
  });

  it('binds the intent to actor, scope, Order, expected values and received cash', () => {
    for (const change of [
      { actorId: '664f1a2b3c4d5e6f7a8b9011' },
      { restaurantId: '664f1a2b3c4d5e6f7a8b9012' },
      { orderId: '664f1a2b3c4d5e6f7a8b9013' },
      { expectedVersion: 4 },
      { expectedTotal: 100_001 },
      { cashTendered: 200_001 },
      { notes: '' },
    ])
      expect(fingerprintPayment({ ...input, ...change })).not.toBe(fingerprintPayment(input));
  });

  it('distinguishes methods and preserves the meaningful bank reference', () => {
    const bank = {
      actorId: input.actorId,
      restaurantId: input.restaurantId,
      orderId: input.orderId,
      expectedVersion: input.expectedVersion,
      expectedTotal: input.expectedTotal,
      method: 'banking_transfer',
      referenceNumber: 'BANK-001',
      confirmedReceived: true,
    } satisfies PaymentFingerprintInput;
    expect(fingerprintPayment(bank)).not.toBe(fingerprintPayment(input));
    expect(fingerprintPayment({ ...bank, referenceNumber: 'BANK-002' })).not.toBe(
      fingerprintPayment(bank),
    );
    expect(fingerprintPayment({ ...bank, referenceNumber: 'bank-001' })).not.toBe(
      fingerprintPayment(bank),
    );
    expect(fingerprintPayment({ ...bank, notes: null })).toBe(fingerprintPayment(bank));
  });
});
