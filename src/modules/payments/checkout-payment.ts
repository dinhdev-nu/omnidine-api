import type { Types } from 'mongoose';
import { randomBytes } from 'node:crypto';
import { BUSINESS_TIMEZONE } from 'src/config/business.constants';
import type { OrderRecord } from 'src/modules/orders/persistence/order.schema';
import type { RestaurantRecord } from 'src/modules/restaurants/persistence/restaurant.schema';
import type { UserRecord } from 'src/modules/users/persistence/user.schema';
import { fingerprintPayment } from './domain/payment-fingerprint';
import { buildReceiptSnapshot } from './domain/receipt-snapshot';
import type { CheckoutDto } from './dto/checkout.dto';
import type { PaymentRecord } from './persistence/payment.schema';

type PaymentDetails = Omit<PaymentRecord, 'receipt_snapshot'>;

const paymentDate = new Intl.DateTimeFormat('en', {
  timeZone: BUSINESS_TIMEZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

export function paymentNumber(now: Date): string {
  const parts = paymentDate.formatToParts(now);
  const year = parts.find((part) => part.type === 'year')?.value;
  const month = parts.find((part) => part.type === 'month')?.value;
  const day = parts.find((part) => part.type === 'day')?.value;
  if (!year || !month || !day) throw new Error('The business date is unavailable.');
  return `PAY-${year}${month}${day}-${randomBytes(5).toString('hex').toUpperCase()}`;
}

export function checkoutFingerprint(
  actorId: string,
  restaurantId: Types.ObjectId,
  orderId: Types.ObjectId,
  dto: CheckoutDto,
): string {
  const scope = {
    actorId,
    restaurantId: restaurantId.toHexString(),
    orderId: orderId.toHexString(),
    expectedVersion: dto.expected_version,
    expectedTotal: dto.expected_total,
    notes: dto.notes,
  };
  return fingerprintPayment(
    dto.method === 'cash'
      ? { ...scope, method: dto.method, cashTendered: dto.cash_tendered }
      : {
          ...scope,
          method: dto.method,
          referenceNumber: dto.reference_number,
          confirmedReceived: dto.confirmed_received,
        },
  );
}

export function buildCheckoutPayment(input: {
  id: Types.ObjectId;
  number: string;
  now: Date;
  order: OrderRecord;
  restaurant: RestaurantRecord;
  cashier: Pick<UserRecord, '_id' | 'full_name'>;
  dto: CheckoutDto;
  fingerprint: string;
}): PaymentRecord {
  const { id, number, now, order, restaurant, cashier, dto, fingerprint } = input;
  const cashTendered = dto.method === 'cash' ? dto.cash_tendered : null;
  const details: PaymentDetails = {
    _id: id,
    restaurant_id: restaurant._id,
    order_id: order._id,
    payment_number: number,
    amount: order.total_amount,
    method: dto.method,
    status: 'completed',
    cash_tendered: cashTendered,
    change_amount: cashTendered === null ? 0 : cashTendered - order.total_amount,
    reference_number: dto.method === 'banking_transfer' ? dto.reference_number : null,
    idempotency_key: dto.idempotency_key.toLowerCase(),
    request_fingerprint: fingerprint,
    processed_by_user_id: cashier._id,
    processed_at: now,
    notes: dto.notes ?? null,
    created_at: now,
    updated_at: now,
  };
  return {
    ...details,
    receipt_snapshot: receiptForPayment(details, order, restaurant, cashier.full_name),
  };
}

function receiptForPayment(
  payment: PaymentDetails,
  order: OrderRecord,
  restaurant: RestaurantRecord,
  cashierName: string,
): PaymentRecord['receipt_snapshot'] {
  return buildReceiptSnapshot({
    paymentId: payment._id,
    paymentNumber: payment.payment_number,
    order: {
      id: payment.order_id,
      orderNumber: order.order_number,
      orderType: order.order_type,
      table: order.table_snapshot,
      items: order.items.map((item) => ({
        id: item._id,
        itemName: item.item_name,
        unitPrice: item.unit_price,
        quantity: item.quantity,
        totalPrice: item.total_price,
        notes: item.notes,
        status: item.status,
      })),
      subtotal: order.subtotal,
      discountType: order.discount_type,
      discountValue: order.discount_value,
      discountAmount: order.discount_amount,
      taxRate: order.tax_rate,
      serviceChargeRate: order.service_charge_rate,
      taxAmount: order.tax_amount,
      serviceChargeAmount: order.service_charge_amount,
      totalAmount: order.total_amount,
    },
    restaurant: {
      id: restaurant._id,
      name: restaurant.name,
      address: restaurant.address,
      city: restaurant.city,
      phone: restaurant.phone,
    },
    processedBy: { userId: payment.processed_by_user_id, fullName: cashierName },
    method: payment.method,
    amount: payment.amount,
    cashTendered: payment.cash_tendered,
    changeAmount: payment.change_amount,
    referenceNumber: payment.reference_number,
    processedAt: payment.processed_at,
  });
}
