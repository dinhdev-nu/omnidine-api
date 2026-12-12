import { APP_CURRENCY } from 'src/config/business.constants';
import type {
  OrderDiscountType,
  OrderItemStatus,
  OrderType,
} from 'src/modules/orders/order.constants';
import type { PaymentMethod } from '../payment.constants';

// The domain copies identifiers unchanged. Only the HTTP mapper serializes them.
export interface ReceiptSnapshot<Id> {
  payment_id: Id;
  payment_number: string;
  order_id: Id;
  order_number: string;
  order_type: OrderType;
  restaurant: { id: Id; name: string; address: string; city: string; phone: string | null };
  table: { table_number: string; name: string | null } | null;
  items: {
    order_item_id: Id;
    item_name: string;
    unit_price: number;
    quantity: number;
    total_price: number;
    notes: string | null;
  }[];
  subtotal: number;
  discount_type: OrderDiscountType;
  discount_value: number;
  discount_amount: number;
  tax_rate: number;
  service_charge_rate: number;
  tax_amount: number;
  service_charge_amount: number;
  total_amount: number;
  currency: typeof APP_CURRENCY;
  method: PaymentMethod;
  amount: number;
  cash_tendered: number | null;
  change_amount: number;
  reference_number: string | null;
  processed_by: { user_id: Id; full_name: string };
  processed_at: Date;
}

export interface ReceiptSnapshotInput<Id> {
  paymentId: Id;
  paymentNumber: string;
  order: {
    id: Id;
    orderNumber: string;
    orderType: OrderType;
    table: ReceiptSnapshot<Id>['table'];
    items: readonly {
      id: Id;
      itemName: string;
      unitPrice: number;
      quantity: number;
      totalPrice: number;
      notes: string | null;
      status: OrderItemStatus;
    }[];
    subtotal: number;
    discountType: OrderDiscountType;
    discountValue: number;
    discountAmount: number;
    taxRate: number;
    serviceChargeRate: number;
    taxAmount: number;
    serviceChargeAmount: number;
    totalAmount: number;
  };
  restaurant: ReceiptSnapshot<Id>['restaurant'];
  processedBy: { userId: Id; fullName: string };
  method: PaymentMethod;
  amount: number;
  cashTendered: number | null;
  changeAmount: number;
  referenceNumber: string | null;
  processedAt: Date;
}

export function buildReceiptSnapshot<Id>(input: ReceiptSnapshotInput<Id>): ReceiptSnapshot<Id> {
  const chargeableItems = input.order.items.filter((item) => item.status !== 'cancelled');
  if (chargeableItems.length === 0 || chargeableItems.some((item) => item.status !== 'served'))
    throw new Error('A receipt requires served chargeable items.');
  return {
    payment_id: input.paymentId,
    payment_number: input.paymentNumber,
    order_id: input.order.id,
    order_number: input.order.orderNumber,
    order_type: input.order.orderType,
    restaurant: {
      id: input.restaurant.id,
      name: input.restaurant.name,
      address: input.restaurant.address,
      city: input.restaurant.city,
      phone: input.restaurant.phone,
    },
    table: input.order.table
      ? { table_number: input.order.table.table_number, name: input.order.table.name }
      : null,
    items: chargeableItems.map((item) => ({
      order_item_id: item.id,
      item_name: item.itemName,
      unit_price: item.unitPrice,
      quantity: item.quantity,
      total_price: item.totalPrice,
      notes: item.notes,
    })),
    subtotal: input.order.subtotal,
    discount_type: input.order.discountType,
    discount_value: input.order.discountValue,
    discount_amount: input.order.discountAmount,
    tax_rate: input.order.taxRate,
    service_charge_rate: input.order.serviceChargeRate,
    tax_amount: input.order.taxAmount,
    service_charge_amount: input.order.serviceChargeAmount,
    total_amount: input.order.totalAmount,
    currency: APP_CURRENCY,
    method: input.method,
    amount: input.amount,
    cash_tendered: input.cashTendered,
    change_amount: input.changeAmount,
    reference_number: input.referenceNumber,
    processed_by: {
      user_id: input.processedBy.userId,
      full_name: input.processedBy.fullName,
    },
    processed_at: new Date(input.processedAt.getTime()),
  };
}
