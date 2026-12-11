import { createHash } from 'node:crypto';

interface PaymentFingerprintScope {
  readonly actorId: string;
  readonly restaurantId: string;
  readonly orderId: string;
  readonly expectedVersion: number;
  readonly expectedTotal: number;
  readonly notes?: string | null;
}

export type PaymentFingerprintInput = PaymentFingerprintScope &
  (
    | { readonly method: 'cash'; readonly cashTendered: number }
    | {
        readonly method: 'banking_transfer';
        readonly referenceNumber: string;
        readonly confirmedReceived: true;
      }
  );

export function fingerprintPayment(input: PaymentFingerprintInput): string {
  const payment =
    input.method === 'cash'
      ? { cash_tendered: input.cashTendered }
      : {
          reference_number: input.referenceNumber,
          confirmed_received: input.confirmedReceived,
        };
  return createHash('sha256')
    .update(
      JSON.stringify({
        actor_id: input.actorId.toLowerCase(),
        restaurant_id: input.restaurantId.toLowerCase(),
        order_id: input.orderId.toLowerCase(),
        method: input.method,
        expected_version: input.expectedVersion,
        expected_total: input.expectedTotal,
        ...payment,
        notes: input.notes ?? null,
      }),
    )
    .digest('hex');
}
