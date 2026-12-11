import {
  fingerprintPosOrder,
  fingerprintQrOrder,
  hashQrToken,
} from 'src/modules/orders/domain/order-fingerprint';
import type { PosOrderFingerprintInput } from 'src/modules/orders/domain/order-fingerprint';

const input: PosOrderFingerprintInput = {
  actorId: '664f1a2b3c4d5e6f7a8b9001',
  restaurantId: '664f1a2b3c4d5e6f7a8b9002',
  orderType: 'dine_in',
  tableId: '664f1a2b3c4d5e6f7a8b9003',
  items: [{ menu_item_id: '664f1a2b3c4d5e6f7a8b9004', quantity: 2 }],
};
const qrCode = '664f1a2b-3c4d-45e6-a7a8-b90011223344';

describe('Order creation fingerprints', () => {
  it('normalizes ID casing and omitted nullable fields without mutating the request', () => {
    const original = JSON.stringify(input);
    expect(
      fingerprintPosOrder({
        ...input,
        actorId: input.actorId.toUpperCase(),
        restaurantId: input.restaurantId.toUpperCase(),
        tableId: input.tableId?.toUpperCase(),
        items: input.items.map((item) => ({
          ...item,
          menu_item_id: item.menu_item_id.toUpperCase(),
          notes: null,
        })),
        notes: null,
        customerName: null,
        customerPhone: null,
      }),
    ).toBe(fingerprintPosOrder(input));
    expect(JSON.stringify(input)).toBe(original);
    expect(fingerprintPosOrder(input)).toMatch(/^[a-f\d]{64}$/u);
  });

  it('binds POS attempts to actor, restaurant, table, type and the normalized customer payload', () => {
    for (const change of [
      { actorId: '664f1a2b3c4d5e6f7a8b9011' },
      { restaurantId: '664f1a2b3c4d5e6f7a8b9012' },
      { tableId: '664f1a2b3c4d5e6f7a8b9013' },
      { orderType: 'takeaway' as const },
      { customerName: '' },
      { customerPhone: '0900000000' },
      { notes: ' ' },
    ])
      expect(fingerprintPosOrder({ ...input, ...change })).not.toBe(fingerprintPosOrder(input));
  });

  it('preserves item order, repeated lines, quantity and notes rather than sorting or merging them', () => {
    const items = [
      { menu_item_id: '664f1a2b3c4d5e6f7a8b9004', quantity: 1, notes: 'No ice' },
      { menu_item_id: '664f1a2b3c4d5e6f7a8b9004', quantity: 1, notes: 'Extra ice' },
    ];
    const original = fingerprintPosOrder({ ...input, items });
    expect(fingerprintPosOrder({ ...input, items: [...items].reverse() })).not.toBe(original);
    expect(fingerprintPosOrder({ ...input, items: [{ ...items[0], quantity: 2 }] })).not.toBe(
      original,
    );
    expect(
      fingerprintPosOrder({ ...input, items: items.map((item) => ({ ...item, notes: null })) }),
    ).not.toBe(original);
  });

  it('binds QR replay to the normalized original token and original item payload only', () => {
    const qrInput = { qrCode, items: input.items };
    expect(hashQrToken(qrCode)).toBe(hashQrToken(qrCode.toUpperCase()));
    expect(fingerprintQrOrder(qrInput)).toBe(
      fingerprintQrOrder({ ...qrInput, qrCode: qrCode.toUpperCase(), notes: null }),
    );
    expect(
      fingerprintQrOrder({ ...qrInput, qrCode: '664f1a2b-3c4d-45e6-a7a8-b90011223345' }),
    ).not.toBe(fingerprintQrOrder(qrInput));
    expect(fingerprintQrOrder({ ...qrInput, notes: '' })).not.toBe(fingerprintQrOrder(qrInput));
  });
});
