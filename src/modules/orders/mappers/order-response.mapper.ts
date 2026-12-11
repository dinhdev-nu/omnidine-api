import { APP_CURRENCY } from 'src/config/business.constants';
import type { OrderRecord } from '../persistence/order.schema';

export interface OrderItemResponse {
  id: string;
  menu_item_id: string;
  item_name: string;
  unit_price: number;
  quantity: number;
  total_price: number;
  notes: string | null;
  status: OrderRecord['items'][number]['status'];
  cancelled_by_user_id: string | null;
  cancelled_at: string | null;
  cancel_reason: string | null;
}

export interface PublicOrderAcknowledgmentResponse {
  id: string;
  order_number: string;
  table: { table_number: string; name: string | null };
  status: 'pending';
  total_amount: number;
  currency: typeof APP_CURRENCY;
  created_at: string;
}

export function toPublicOrderAcknowledgment(order: OrderRecord): PublicOrderAcknowledgmentResponse {
  const acknowledgment = order.creation_ack_snapshot;
  if (!acknowledgment) throw new Error('The QR creation acknowledgment is unavailable.');
  return {
    id: acknowledgment.id.toHexString(),
    order_number: acknowledgment.order_number,
    table: {
      table_number: acknowledgment.table.table_number,
      name: acknowledgment.table.name,
    },
    status: acknowledgment.status,
    total_amount: acknowledgment.total_amount,
    currency: acknowledgment.currency,
    created_at: acknowledgment.created_at.toISOString(),
  };
}

export interface OrderResponse {
  id: string;
  restaurant_id: string;
  order_number: string;
  order_type: OrderRecord['order_type'];
  source: OrderRecord['source'];
  request_id: string;
  table_id: string | null;
  table_snapshot: { table_number: string; name: string | null } | null;
  customer_name: string | null;
  customer_phone: string | null;
  notes: string | null;
  status: OrderRecord['status'];
  payment_status: OrderRecord['payment_status'];
  version: number;
  payment_id: string | null;
  items: OrderItemResponse[];
  subtotal: number;
  discount_type: OrderRecord['discount_type'];
  discount_value: number;
  discount_amount: number;
  tax_rate: number;
  service_charge_rate: number;
  tax_amount: number;
  service_charge_amount: number;
  total_amount: number;
  currency: typeof APP_CURRENCY;
  created_by_user_id: string | null;
  confirmed_by_user_id: string | null;
  confirmed_at: string | null;
  cancelled_by_user_id: string | null;
  cancelled_at: string | null;
  cancel_reason: string | null;
  discount_by_user_id: string | null;
  discount_reason: string | null;
  completed_at: string | null;
  created_at: string;
  updated_at: string;
}

export function toOrderResponse(order: OrderRecord): OrderResponse {
  return {
    id: order._id.toHexString(),
    restaurant_id: order.restaurant_id.toHexString(),
    order_number: order.order_number,
    order_type: order.order_type,
    source: order.source,
    request_id: order.request_id,
    table_id: order.table_id?.toHexString() ?? null,
    table_snapshot: order.table_snapshot
      ? { table_number: order.table_snapshot.table_number, name: order.table_snapshot.name }
      : null,
    customer_name: order.customer_name,
    customer_phone: order.customer_phone,
    notes: order.notes,
    status: order.status,
    payment_status: order.payment_status,
    version: order.__v,
    payment_id: order.payment_id?.toHexString() ?? null,
    items: order.items.map((item) => ({
      id: item._id.toHexString(),
      menu_item_id: item.menu_item_id.toHexString(),
      item_name: item.item_name,
      unit_price: item.unit_price,
      quantity: item.quantity,
      total_price: item.total_price,
      notes: item.notes,
      status: item.status,
      cancelled_by_user_id: item.cancelled_by_user_id?.toHexString() ?? null,
      cancelled_at: item.cancelled_at?.toISOString() ?? null,
      cancel_reason: item.cancel_reason,
    })),
    subtotal: order.subtotal,
    discount_type: order.discount_type,
    discount_value: order.discount_value,
    discount_amount: order.discount_amount,
    tax_rate: order.tax_rate,
    service_charge_rate: order.service_charge_rate,
    tax_amount: order.tax_amount,
    service_charge_amount: order.service_charge_amount,
    total_amount: order.total_amount,
    currency: APP_CURRENCY,
    created_by_user_id: order.created_by_user_id?.toHexString() ?? null,
    confirmed_by_user_id: order.confirmed_by_user_id?.toHexString() ?? null,
    confirmed_at: order.confirmed_at?.toISOString() ?? null,
    cancelled_by_user_id: order.cancelled_by_user_id?.toHexString() ?? null,
    cancelled_at: order.cancelled_at?.toISOString() ?? null,
    cancel_reason: order.cancel_reason,
    discount_by_user_id: order.discount_by_user_id?.toHexString() ?? null,
    discount_reason: order.discount_reason,
    completed_at: order.completed_at?.toISOString() ?? null,
    created_at: order.created_at.toISOString(),
    updated_at: order.updated_at.toISOString(),
  };
}
