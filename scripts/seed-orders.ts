import { Types } from 'mongoose';
import { randomUUID } from 'node:crypto';
import { APP_CURRENCY, BUSINESS_TIMEZONE } from 'src/config/business.constants';
import type { MenuItem } from 'src/modules/menu/persistence/menu-item.schema';
import {
  fingerprintPosOrder,
  fingerprintQrOrder,
  hashQrToken,
} from 'src/modules/orders/domain/order-fingerprint';
import { calculateOrderTotals } from 'src/modules/orders/domain/order-totals';
import type { OrderTotalsInput } from 'src/modules/orders/domain/order-totals';
import { orderNumber } from 'src/modules/orders/order-number';
import type { OrderItem } from 'src/modules/orders/persistence/order-item.schema';
import type { Order } from 'src/modules/orders/persistence/order.schema';
import {
  buildCheckoutPayment,
  checkoutFingerprint,
  paymentNumber,
} from 'src/modules/payments/checkout-payment';
import type { CheckoutDto } from 'src/modules/payments/dto/checkout.dto';
import type { Payment } from 'src/modules/payments/persistence/payment.schema';
import type { Restaurant } from 'src/modules/restaurants/persistence/restaurant.schema';
import { reportPeriod } from 'src/modules/reports/domain/report-period';
import type { Table } from 'src/modules/tables/persistence/table.schema';
import type { User } from 'src/modules/users/persistence/user.schema';

const MINUTE = 60_000;
const DAY = 1_440 * MINUTE;
const PROGRESS = { pending: 0, preparing: 1, ready: 2, served: 3 };

interface Venue {
  restaurant: Restaurant;
  items: MenuItem[];
  tables: Table[];
  cashier: Pick<User, '_id' | 'full_name'>;
}

interface SampleOrder {
  restaurant: Restaurant;
  actor: Types.ObjectId | null;
  table?: Table;
  lines: [item: MenuItem, quantity: number][];
  createdAt: Date;
  progress?: keyof typeof PROGRESS;
  discount?: OrderTotalsInput['discount'];
}

function createOrder(input: SampleOrder): Order {
  const { restaurant, actor, table, lines, createdAt, progress = 'pending' } = input;
  const discount = input.discount ?? { type: 'none', value: 0 };
  const id = new Types.ObjectId();
  const number = orderNumber(createdAt);
  const updatedAt = new Date(createdAt.getTime() + PROGRESS[progress] * 4 * MINUTE);
  const items = lines.map<OrderItem>(([item, quantity]) => ({
    _id: new Types.ObjectId(),
    menu_item_id: item._id,
    item_name: item.name,
    unit_price: item.base_price,
    quantity,
    total_price: item.base_price * quantity,
    notes: null,
    status: progress,
    cancelled_by_user_id: null,
    cancelled_at: null,
    cancel_reason: null,
    updated_at: updatedAt,
  }));
  const result = calculateOrderTotals({
    items: items.map((item) => ({
      unitPrice: item.unit_price,
      quantity: item.quantity,
      status: item.status,
    })),
    discount,
    taxRate: restaurant.tax_rate,
    serviceChargeRate: restaurant.service_charge_rate,
  });
  if (!result.allowed) throw new Error(`Invalid demo order: ${result.reason}.`);
  const { totals } = result;
  const requested = items.map((item) => ({
    menu_item_id: item.menu_item_id.toHexString(),
    quantity: item.quantity,
  }));
  const tableSnapshot = table ? { table_number: table.table_number, name: table.name } : null;
  const orderType = table ? 'dine_in' : 'takeaway';
  let fingerprint: string;
  const qr: Pick<Order, 'qr_token_hash' | 'creation_ack_snapshot'> = {};
  if (actor) {
    fingerprint = fingerprintPosOrder({
      actorId: actor.toHexString(),
      restaurantId: restaurant._id.toHexString(),
      orderType,
      tableId: table?._id.toHexString(),
      items: requested,
    });
  } else {
    if (!table || !tableSnapshot || progress !== 'pending' || discount.type !== 'none')
      throw new Error('A new QR order requires a table and pending items.');
    fingerprint = fingerprintQrOrder({ qrCode: table.qr_code, items: requested });
    qr.qr_token_hash = hashQrToken(table.qr_code);
    qr.creation_ack_snapshot = {
      id,
      order_number: number,
      table: tableSnapshot,
      status: 'pending',
      total_amount: totals.totalAmount,
      currency: APP_CURRENCY,
      created_at: createdAt,
    };
  }
  return {
    _id: id,
    restaurant_id: restaurant._id,
    order_number: number,
    order_type: orderType,
    source: actor ? 'pos' : 'qr',
    request_id: randomUUID(),
    request_fingerprint: fingerprint,
    ...qr,
    table_id: table?._id ?? null,
    table_snapshot: tableSnapshot,
    customer_name: null,
    customer_phone: null,
    notes: null,
    status: actor ? 'confirmed' : 'pending',
    payment_status: 'unpaid',
    payment_id: null,
    items,
    subtotal: totals.subtotal,
    discount_type: discount.type,
    discount_value: discount.value,
    discount_amount: totals.discountAmount,
    tax_rate: restaurant.tax_rate,
    service_charge_rate: restaurant.service_charge_rate,
    tax_amount: totals.taxAmount,
    service_charge_amount: totals.serviceChargeAmount,
    total_amount: totals.totalAmount,
    created_by_user_id: actor,
    confirmed_by_user_id: actor,
    confirmed_at: actor ? createdAt : null,
    cancelled_by_user_id: null,
    cancelled_at: null,
    cancel_reason: null,
    discount_by_user_id: discount.type === 'none' ? null : restaurant.owner_id,
    discount_reason: discount.type === 'none' ? null : 'Ưu đãi khách quen',
    completed_at: null,
    __v: items.length * PROGRESS[progress] + (discount.type === 'none' ? 0 : 1),
    created_at: createdAt,
    updated_at: updatedAt,
  };
}

function sale(venue: Venue, index: number, paidAt: Date): { order: Order; payment: Payment } {
  const { restaurant, cashier } = venue;
  const menu = venue.items.filter((item) => item.is_available);
  const tables = venue.tables.filter((table) => table.is_active && !table.active_order_id);
  const order = createOrder({
    restaurant,
    actor: cashier._id,
    table: index % 3 === 0 ? undefined : tables[index % tables.length],
    lines: [
      [menu[index % menu.length], 1 + (index % 3)],
      [menu[(index + 5) % menu.length], 1],
    ],
    createdAt: new Date(paidAt.getTime() - 25 * MINUTE),
    progress: 'served',
    discount:
      index % 5 === 0
        ? { type: 'percent', value: 0.1 }
        : index % 4 === 0
          ? { type: 'fixed', value: 10_000 }
          : undefined,
  });
  const intent = {
    idempotency_key: randomUUID(),
    expected_version: order.__v,
    expected_total: order.total_amount,
  };
  const dto: CheckoutDto =
    index % 2 === 0
      ? {
          ...intent,
          method: 'cash',
          cash_tendered: Math.ceil(order.total_amount / 50_000) * 50_000,
        }
      : {
          ...intent,
          method: 'banking_transfer',
          reference_number: `GD-${order.order_number}`,
          confirmed_received: true,
        };
  const payment = buildCheckoutPayment({
    id: new Types.ObjectId(),
    number: paymentNumber(paidAt),
    now: paidAt,
    order,
    restaurant,
    cashier,
    dto,
    fingerprint: checkoutFingerprint(cashier._id.toHexString(), restaurant._id, order._id, dto),
  });
  return {
    payment,
    order: {
      ...order,
      status: 'completed',
      payment_status: 'paid',
      payment_id: payment._id,
      completed_at: paidAt,
      updated_at: paidAt,
      __v: order.__v + 1,
    },
  };
}

export function demoOrders(
  a1: Venue,
  b1: Venue,
  now: Date,
): { orders: Order[]; payments: Payment[] } {
  const { restaurant, cashier, items } = a1;
  const orders = [
    createOrder({ restaurant, actor: restaurant.owner_id, lines: [[items[0], 2]], createdAt: now }),
    createOrder({ restaurant, actor: cashier._id, lines: [[items[1], 1]], createdAt: now }),
  ];
  const payments: Payment[] = [];
  function dineIn(venue: Venue, table: Table, progress: keyof typeof PROGRESS, minutesAgo: number) {
    const menu = venue.items.filter((item) => item.is_available);
    const order = createOrder({
      restaurant: venue.restaurant,
      actor: progress === 'pending' ? null : venue.cashier._id,
      table,
      lines: [
        [menu[minutesAgo % menu.length], 2],
        [menu[menu.length - 1], 1],
      ],
      progress,
      createdAt: new Date(now.getTime() - minutesAgo * MINUTE),
    });
    table.status = 'occupied';
    table.active_order_id = order._id;
    table.updated_at = order.created_at;
    orders.push(order);
  }
  dineIn(a1, a1.tables[2], 'pending', 2);
  dineIn(a1, a1.tables[3], 'preparing', 7);
  dineIn(a1, a1.tables[4], 'ready', 12);
  dineIn(a1, a1.tables[5], 'served', 21);
  dineIn(b1, b1.tables[1], 'served', 18);

  const date = new Intl.DateTimeFormat('sv-SE', { timeZone: BUSINESS_TIMEZONE }).format(now);
  const today = reportPeriod(date);
  if (!today) throw new Error('Invalid business date.');
  function paid(venue: Venue, index: number, timestamp: number) {
    const { order, payment } = sale(venue, index, new Date(Math.min(timestamp, now.getTime())));
    orders.push(order);
    payments.push(payment);
  }
  for (let day = 0; day < 30; day++) {
    const start = today.start.getTime() - day * DAY;
    paid(a1, day * 2, start + (11 * 60 + day) * MINUTE);
    if (day > 0) paid(a1, day * 2 + 1, start + (19 * 60 + day) * MINUTE);
    if (day % 4 === 0) paid(b1, day / 4, start + (12 * 60 + day) * MINUTE);
    if (day % 8 === 0) {
      const cancelledAt = new Date(Math.min(start + 10 * 60 * MINUTE, now.getTime()));
      const order = createOrder({
        restaurant,
        actor: cashier._id,
        lines: [[items[2], 1]],
        createdAt: new Date(cancelledAt.getTime() - 3 * MINUTE),
      });
      orders.push({
        ...order,
        status: 'cancelled',
        cancelled_at: cancelledAt,
        cancelled_by_user_id: restaurant.owner_id,
        cancel_reason: 'Khách đổi ý trước khi bếp nhận món',
        updated_at: cancelledAt,
        __v: order.__v + 1,
      });
    }
  }
  return { orders, payments };
}
