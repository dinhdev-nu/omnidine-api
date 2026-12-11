import { createHash } from 'node:crypto';
import type { OrderType } from '../order.constants';

export interface OrderFingerprintItem {
  readonly menu_item_id: string;
  readonly quantity: number;
  readonly notes?: string | null;
}

export interface PosOrderFingerprintInput {
  readonly actorId: string;
  readonly restaurantId: string;
  readonly orderType: OrderType;
  readonly tableId?: string | null;
  readonly items: readonly OrderFingerprintItem[];
  readonly notes?: string | null;
  readonly customerName?: string | null;
  readonly customerPhone?: string | null;
}

export interface QrOrderFingerprintInput {
  readonly qrCode: string;
  readonly items: readonly OrderFingerprintItem[];
  readonly notes?: string | null;
}

function fingerprint(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

function normalizedItems(items: readonly OrderFingerprintItem[]) {
  return items.map((item) => ({
    menu_item_id: item.menu_item_id.toLowerCase(),
    quantity: item.quantity,
    notes: item.notes ?? null,
  }));
}

export function hashQrToken(qrCode: string): string {
  return createHash('sha256').update(qrCode.toLowerCase()).digest('hex');
}

export function fingerprintPosOrder(input: PosOrderFingerprintInput): string {
  return fingerprint({
    actor_id: input.actorId.toLowerCase(),
    restaurant_id: input.restaurantId.toLowerCase(),
    order_type: input.orderType,
    table_id: input.orderType === 'dine_in' ? input.tableId?.toLowerCase() : null,
    items: normalizedItems(input.items),
    notes: input.notes ?? null,
    customer_name: input.customerName ?? null,
    customer_phone: input.customerPhone ?? null,
  });
}

export function fingerprintQrOrder(input: QrOrderFingerprintInput): string {
  return fingerprint({
    qr_token_hash: hashQrToken(input.qrCode),
    items: normalizedItems(input.items),
    notes: input.notes ?? null,
  });
}
