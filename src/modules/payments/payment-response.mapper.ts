import { APP_CURRENCY } from 'src/config/business.constants';
import type { ReceiptSnapshot } from './domain/receipt-snapshot';
import type { PaymentMethod, PaymentStatus } from './payment.constants';
import type { PaymentRecord } from './persistence/payment.schema';
import type { ReceiptRecord } from './persistence/receipt.schema';

export type ReceiptResponse = Omit<ReceiptSnapshot<string>, 'processed_at'> & {
  processed_at: string;
};

export interface PaymentResponse {
  id: string;
  restaurant_id: string;
  order_id: string;
  payment_number: string;
  amount: number;
  currency: typeof APP_CURRENCY;
  method: PaymentMethod;
  status: PaymentStatus;
  cash_tendered: number | null;
  change_amount: number;
  reference_number: string | null;
  idempotency_key: string;
  processed_by_user_id: string;
  processed_at: string;
  notes: string | null;
  receipt: ReceiptResponse;
  created_at: string;
  updated_at: string;
}

export function toReceiptResponse(receipt: ReceiptRecord): ReceiptResponse {
  return {
    payment_id: receipt.payment_id.toHexString(),
    payment_number: receipt.payment_number,
    order_id: receipt.order_id.toHexString(),
    order_number: receipt.order_number,
    order_type: receipt.order_type,
    restaurant: {
      id: receipt.restaurant.id.toHexString(),
      name: receipt.restaurant.name,
      address: receipt.restaurant.address,
      city: receipt.restaurant.city,
      phone: receipt.restaurant.phone,
    },
    table: receipt.table
      ? { table_number: receipt.table.table_number, name: receipt.table.name }
      : null,
    items: receipt.items.map((item) => ({
      order_item_id: item.order_item_id.toHexString(),
      item_name: item.item_name,
      unit_price: item.unit_price,
      quantity: item.quantity,
      total_price: item.total_price,
      notes: item.notes,
    })),
    subtotal: receipt.subtotal,
    discount_type: receipt.discount_type,
    discount_value: receipt.discount_value,
    discount_amount: receipt.discount_amount,
    tax_rate: receipt.tax_rate,
    service_charge_rate: receipt.service_charge_rate,
    tax_amount: receipt.tax_amount,
    service_charge_amount: receipt.service_charge_amount,
    total_amount: receipt.total_amount,
    currency: receipt.currency,
    method: receipt.method,
    amount: receipt.amount,
    cash_tendered: receipt.cash_tendered,
    change_amount: receipt.change_amount,
    reference_number: receipt.reference_number,
    processed_by: {
      user_id: receipt.processed_by.user_id.toHexString(),
      full_name: receipt.processed_by.full_name,
    },
    processed_at: receipt.processed_at.toISOString(),
  };
}

export function toPaymentResponse(payment: PaymentRecord): PaymentResponse {
  return {
    id: payment._id.toHexString(),
    restaurant_id: payment.restaurant_id.toHexString(),
    order_id: payment.order_id.toHexString(),
    payment_number: payment.payment_number,
    amount: payment.amount,
    currency: APP_CURRENCY,
    method: payment.method,
    status: payment.status,
    cash_tendered: payment.cash_tendered,
    change_amount: payment.change_amount,
    reference_number: payment.reference_number,
    idempotency_key: payment.idempotency_key,
    processed_by_user_id: payment.processed_by_user_id.toHexString(),
    processed_at: payment.processed_at.toISOString(),
    notes: payment.notes,
    receipt: toReceiptResponse(payment.receipt_snapshot),
    created_at: payment.created_at.toISOString(),
    updated_at: payment.updated_at.toISOString(),
  };
}
