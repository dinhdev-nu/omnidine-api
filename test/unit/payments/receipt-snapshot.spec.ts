import { model, Types } from 'mongoose';
import {
  buildReceiptSnapshot,
  type ReceiptSnapshotInput,
} from 'src/modules/payments/domain/receipt-snapshot';
import { toPaymentResponse, toReceiptResponse } from 'src/modules/payments/payment-response.mapper';
import {
  Payment,
  PaymentSchema,
  type PaymentRecord,
} from 'src/modules/payments/persistence/payment.schema';

const PaymentModel = model<Payment>('PaymentReceiptValidation', PaymentSchema);
const paymentId = '664f1a2b3c4d5e6f7a8b9801';
const restaurantId = '664f1a2b3c4d5e6f7a8b9101';
const orderId = '664f1a2b3c4d5e6f7a8b9701';
const userId = '664f1a2b3c4d5e6f7a8b9001';
const itemId = '664f1a2b3c4d5e6f7a8b9702';
const processedAt = '2026-12-11T13:04:05.000Z';

function receiptInput(): ReceiptSnapshotInput<Types.ObjectId> {
  return {
    paymentId: new Types.ObjectId(paymentId),
    paymentNumber: 'PAY-20261211-ABC123',
    order: {
      id: new Types.ObjectId(orderId),
      orderNumber: 'ORD-20261211-ABC123',
      orderType: 'dine_in',
      table: { table_number: 'T-01', name: 'Window' },
      items: [
        {
          id: new Types.ObjectId(itemId),
          itemName: 'Phở bò',
          unitPrice: 40000,
          quantity: 2,
          totalPrice: 80000,
          notes: 'No onion',
          status: 'served',
        },
        {
          id: new Types.ObjectId('664f1a2b3c4d5e6f7a8b9703'),
          itemName: 'Cancelled tea',
          unitPrice: 10000,
          quantity: 1,
          totalPrice: 10000,
          notes: null,
          status: 'cancelled',
        },
      ],
      subtotal: 80000,
      discountType: 'percent',
      discountValue: 0.1,
      discountAmount: 8000,
      taxRate: 0.1,
      serviceChargeRate: 0.05,
      taxAmount: 7200,
      serviceChargeAmount: 3600,
      totalAmount: 82800,
    },
    restaurant: {
      id: new Types.ObjectId(restaurantId),
      name: 'Original restaurant',
      address: '12 Original Street',
      city: 'Ho Chi Minh',
      phone: '0901234567',
    },
    processedBy: { userId: new Types.ObjectId(userId), fullName: 'Original cashier' },
    method: 'cash',
    amount: 82800,
    cashTendered: 100000,
    changeAmount: 17200,
    referenceNumber: null,
    processedAt: new Date(processedAt),
  };
}

function paymentRecord(input = receiptInput()): PaymentRecord {
  return {
    _id: input.paymentId,
    restaurant_id: input.restaurant.id,
    order_id: input.order.id,
    payment_number: input.paymentNumber,
    amount: input.amount,
    method: input.method,
    status: 'completed',
    cash_tendered: input.cashTendered,
    change_amount: input.changeAmount,
    reference_number: input.referenceNumber,
    idempotency_key: '78db267b-b070-4dc8-bf6a-df59ce9c1c5a',
    request_fingerprint: 'a'.repeat(64),
    processed_by_user_id: input.processedBy.userId,
    processed_at: new Date(input.processedAt.getTime()),
    notes: null,
    receipt_snapshot: buildReceiptSnapshot(input),
    created_at: new Date(processedAt),
    updated_at: new Date(processedAt),
  };
}

describe('Frozen payment receipts', () => {
  it('copies settled order and identity snapshots, retaining only served chargeable lines', () => {
    const input = receiptInput();
    const receipt = buildReceiptSnapshot(input);

    expect(receipt).toMatchObject({
      payment_id: input.paymentId,
      payment_number: input.paymentNumber,
      order_id: input.order.id,
      restaurant: { id: input.restaurant.id, name: 'Original restaurant' },
      table: { table_number: 'T-01', name: 'Window' },
      subtotal: 80000,
      discount_type: 'percent',
      discount_value: 0.1,
      discount_amount: 8000,
      tax_rate: 0.1,
      service_charge_rate: 0.05,
      tax_amount: 7200,
      service_charge_amount: 3600,
      total_amount: 82800,
      currency: 'VND',
      method: 'cash',
      amount: 82800,
      cash_tendered: 100000,
      change_amount: 17200,
      processed_by: { user_id: input.processedBy.userId, full_name: 'Original cashier' },
    });
    expect(receipt.items).toEqual([
      {
        order_item_id: input.order.items[0].id,
        item_name: 'Phở bò',
        unit_price: 40000,
        quantity: 2,
        total_price: 80000,
        notes: 'No onion',
      },
    ]);

    input.restaurant.name = 'Renamed restaurant';
    input.processedBy.fullName = 'Renamed cashier';
    if (input.order.table) input.order.table.name = 'Renamed table';
    input.order.items = [];
    input.processedAt.setUTCFullYear(2030);

    expect(toReceiptResponse(receipt)).toMatchObject({
      restaurant: { name: 'Original restaurant' },
      table: { name: 'Window' },
      processed_by: { full_name: 'Original cashier' },
      processed_at: processedAt,
      items: [{ item_name: 'Phở bò' }],
    });
  });

  it('rejects receipt generation for an unfinished order or one with no chargeable lines', () => {
    const input = receiptInput();
    input.order.items = input.order.items.map((item) => ({ ...item, status: 'pending' }));
    expect(() => buildReceiptSnapshot(input)).toThrow('served chargeable items');
    input.order.items = input.order.items.map((item) => ({ ...item, status: 'cancelled' }));
    expect(() => buildReceiptSnapshot(input)).toThrow('served chargeable items');
    input.order.items = [];
    expect(() => buildReceiptSnapshot(input)).toThrow('served chargeable items');
  });

  it('maps only public fields from storage and returns independent nested receipt values', () => {
    const record = paymentRecord();
    const response = toPaymentResponse(record);

    expect(response).toMatchObject({
      id: paymentId,
      restaurant_id: restaurantId,
      order_id: orderId,
      processed_by_user_id: userId,
      currency: 'VND',
      processed_at: processedAt,
      receipt: {
        payment_id: paymentId,
        order_id: orderId,
        restaurant: { id: restaurantId },
        items: [{ order_item_id: itemId }],
        processed_by: { user_id: userId },
        processed_at: processedAt,
      },
      created_at: processedAt,
      updated_at: processedAt,
    });
    expect(response).not.toHaveProperty('request_fingerprint');
    expect(response).not.toHaveProperty('receipt_snapshot');
    expect(response).not.toHaveProperty('_id');
    expect(response.receipt.items[0]).not.toHaveProperty('status');
    response.receipt.restaurant.name = 'Response changed';
    response.receipt.items[0].item_name = 'Response changed';
    expect(record.receipt_snapshot.restaurant.name).toBe('Original restaurant');
    expect(record.receipt_snapshot.items[0].item_name).toBe('Phở bò');
  });
});

describe('Strict payment receipt storage', () => {
  it('accepts banking null cash and Unicode limits throughout the frozen snapshot', () => {
    const input = receiptInput();
    input.method = 'banking_transfer';
    input.cashTendered = null;
    input.changeAmount = 0;
    input.referenceNumber = '😀'.repeat(120);
    input.restaurant.name = '😀'.repeat(150);
    input.processedBy.fullName = '😀'.repeat(120);
    const payment = new PaymentModel({ ...paymentRecord(input), notes: '😀'.repeat(2000) });

    expect(payment.validateSync()).toBeUndefined();
    expect(payment.receipt_snapshot.cash_tendered).toBeNull();
    expect(payment.receipt_snapshot).not.toHaveProperty('_id');
    expect(payment.receipt_snapshot.items[0]).not.toHaveProperty('_id');

    payment.reference_number += '😀';
    payment.receipt_snapshot.restaurant.name += '😀';
    expect(Object.keys(payment.validateSync()?.errors ?? {}).sort()).toEqual([
      'receipt_snapshot.restaurant.name',
      'reference_number',
    ]);
  });

  it('rejects unknown embedded fields and invalid monetary or rate values', () => {
    const record = paymentRecord();
    const unknownField = new PaymentModel({
      ...record,
      receipt_snapshot: {
        ...record.receipt_snapshot,
        restaurant: { ...record.receipt_snapshot.restaurant, secret: 'not a receipt field' },
      },
    });
    expect(Object.keys(unknownField.validateSync()?.errors ?? {})).toEqual([
      'receipt_snapshot.restaurant',
    ]);

    const invalid = new PaymentModel({
      ...record,
      amount: Number.MAX_SAFE_INTEGER + 1,
      receipt_snapshot: { ...record.receipt_snapshot, tax_rate: 0.1234567, total_amount: 0 },
    });
    expect(Object.keys(invalid.validateSync()?.errors ?? {}).sort()).toEqual([
      'amount',
      'receipt_snapshot.tax_rate',
      'receipt_snapshot.total_amount',
    ]);
  });
});
