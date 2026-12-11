import {
  responseId,
  responseDate,
  nullableResponseDate,
} from 'src/common/utils/response.util';
import type {
  OrderPersistedResponseDto,
  OrderItemSnapshotResponseDto,
  OrderListItemResponseDto,
} from '../dto/order.dto';
import type { OrderReadModel } from '../schemas/order.schema';
import type { OrderItem } from '../schemas/order-item.schema';

type OrderItemSource = Omit<OrderItem, '_id' | 'updated_at'> &
  Partial<Pick<OrderItem, '_id' | 'updated_at'>>;

export function toOrderItemResponse(
  item: OrderItemSource,
): OrderItemSnapshotResponseDto {
  return {
    ...(item._id ? { id: responseId(item._id) } : {}),
    menu_item_id: responseId(item.menu_item_id),
    item_name: item.item_name,
    quantity: item.quantity,
    unit_price: item.unit_price,
    total_price: item.total_price,
    status: item.status,
    notes: item.notes,
    created_at: responseDate(item.created_at),
    ...(item.updated_at ? { updated_at: responseDate(item.updated_at) } : {}),
  };
}

export function toOrderResponse(
  order: OrderReadModel,
): OrderPersistedResponseDto {
  return {
    id: responseId(order._id),
    order_number: order.order_number,
    restaurant_id: responseId(order.restaurant_id),
    table_id: order.table_id?.toString() ?? null,
    user_id: order.user_id?.toString() ?? null,
    customer_name: order.customer_name,
    customer_phone: order.customer_phone,
    staff_id: order.staff_id?.toString() ?? null,
    order_type: order.order_type,
    status: order.status,
    payment_status: order.payment_status,
    items: order.items.map(toOrderItemResponse),
    subtotal: order.subtotal,
    discount_type: order.discount_type,
    discount_ref: order.discount_ref,
    discount_value: order.discount_value,
    discount_amount: order.discount_amount,
    tax_rate: order.tax_rate,
    tax_amount: order.tax_amount,
    service_charge_rate: order.service_charge_rate,
    service_charge_amount: order.service_charge_amount,
    total_amount: order.total_amount,
    currency: order.currency,
    source: order.source,
    notes: order.notes,
    completed_at: nullableResponseDate(order.completed_at),
    cancelled_at: nullableResponseDate(order.cancelled_at),
    cancel_reason: order.cancel_reason,
    created_at: responseDate(order.created_at),
    updated_at: responseDate(order.updated_at),
  };
}

export function toOrderListItemResponse(
  order: OrderReadModel,
): OrderListItemResponseDto {
  return {
    id: responseId(order._id),
    order_number: order.order_number,
    order_type: order.order_type,
    source: order.source,
    status: order.status,
    payment_status: order.payment_status,
    table_id: order.table_id?.toString() ?? null,
    customer_name: order.customer_name,
    total_amount: order.total_amount,
    currency: order.currency,
    item_count: order.items.length,
    created_at: responseDate(order.created_at),
  };
}
