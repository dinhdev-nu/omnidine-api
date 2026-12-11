import type { Type } from '@nestjs/common';
import { createValidationPipe } from 'src/infrastructure/http/pipes/strict-validation.pipe';
import { CreatePosOrderDto } from 'src/modules/orders/dto/create-pos-order.dto';
import { CreateQrOrderDto } from 'src/modules/orders/dto/create-qr-order.dto';
import { ListOrdersQueryDto } from 'src/modules/orders/dto/list-orders-query.dto';
import { SetOrderDiscountDto } from 'src/modules/orders/dto/set-order-discount.dto';
import { UpdateOrderItemDto } from 'src/modules/orders/dto/update-order-item.dto';

const requestId = '78db267b-b070-4dc8-bf6a-df59ce9c1c5a';
const tableId = '664f1a2b3c4d5e6f7a8b9401';
const menuItemId = '664f1a2b3c4d5e6f7a8b9301';
const line = { menu_item_id: menuItemId, quantity: 1 };

async function validate(
  input: unknown,
  metatype: Type<unknown>,
  type: 'body' | 'query' = 'body',
): Promise<unknown> {
  const result: unknown = await createValidationPipe().transform(input, { type, metatype });
  return result;
}

describe('Order runtime input contracts', () => {
  it('selects the POS table branch at runtime and rejects even null table fields on takeaway', async () => {
    const base = { request_id: requestId, items: [line] };
    await expect(
      validate(
        { ...base, order_type: 'dine_in', table_id: tableId.toUpperCase() },
        CreatePosOrderDto,
      ),
    ).resolves.toMatchObject({ order_type: 'dine_in', table_id: tableId });
    await expect(
      validate({ ...base, order_type: 'takeaway' }, CreatePosOrderDto),
    ).resolves.toMatchObject({ order_type: 'takeaway' });
    for (const payload of [
      { ...base, order_type: 'dine_in' },
      { ...base, order_type: 'dine_in', table_id: null },
      { ...base, order_type: 'takeaway', table_id: tableId },
      { ...base, order_type: 'takeaway', table_id: null },
      { ...base, order_type: 'delivery' },
    ])
      await expect(validate(payload, CreatePosOrderDto)).rejects.toMatchObject({ status: 400 });
  });

  it('normalizes only ID casing and enforces UUIDv4 while rejecting server-owned or QR-forbidden fields', async () => {
    const qr = '38c73085-d3e0-48e3-a604-531a2054af9d';
    const base = { request_id: requestId.toUpperCase(), qr_code: qr.toUpperCase(), items: [line] };
    await expect(validate(base, CreateQrOrderDto)).resolves.toMatchObject({
      request_id: requestId,
      qr_code: qr,
    });
    for (const extra of [
      { request_id: '78db267b-b070-1dc8-bf6a-df59ce9c1c5a' },
      { request_id: ` ${requestId}` },
      { restaurant_id: tableId },
      { source: 'pos' },
      { customer_name: 'Guest' },
      { table_id: tableId },
    ])
      await expect(validate({ ...base, ...extra }, CreateQrOrderDto)).rejects.toMatchObject({
        status: 400,
      });
  });

  it('validates nested line whitelist and Unicode boundaries with a full 100-line request', async () => {
    const notes = '😀'.repeat(2000);
    const base = {
      request_id: requestId,
      order_type: 'takeaway',
      items: Array.from({ length: 100 }, () => ({ ...line, quantity: 99, notes })),
    };
    await expect(validate(base, CreatePosOrderDto)).resolves.toMatchObject({ items: base.items });
    for (const items of [
      [],
      Array.from({ length: 101 }, () => line),
      [{ ...line, quantity: 0 }],
      [{ ...line, quantity: 100 }],
      [{ ...line, quantity: 1.5 }],
      [{ ...line, notes: `${notes}😀` }],
      [{ ...line, unit_price: 1 }],
      [menuItemId],
    ])
      await expect(validate({ ...base, items }, CreatePosOrderDto)).rejects.toMatchObject({
        status: 400,
      });
  });

  it('validates each discount branch including exact six-decimal precision and integer fixed amounts', async () => {
    const base = { expected_version: 0, reason: 'Owner adjustment' };
    for (const discount of [
      { type: 'none', value: 0 },
      { type: 'fixed', value: 1 },
      { type: 'percent', value: 0.000001 },
      { type: 'percent', value: 0.999999 },
    ])
      await expect(validate({ ...base, ...discount }, SetOrderDiscountDto)).resolves.toMatchObject(
        discount,
      );
    for (const discount of [
      { type: 'none', value: 1 },
      { type: 'fixed', value: 1.5 },
      { type: 'fixed', value: Number.MAX_SAFE_INTEGER + 1 },
      { type: 'percent', value: 1 },
      { type: 'percent', value: 0.1234567 },
      { type: 'percent', value: -0.1 },
      { type: 'fixed', value: null },
      { type: 'fixed', value: 1, reason: '   ' },
    ])
      await expect(validate({ ...base, ...discount }, SetOrderDiscountDto)).rejects.toMatchObject({
        status: 400,
      });
  });

  it('requires an actual edit while distinguishing omitted, null and unchanged item fields', async () => {
    await expect(
      validate({ expected_version: 0, notes: null }, UpdateOrderItemDto),
    ).resolves.toEqual({
      expected_version: 0,
      notes: null,
    });
    await expect(
      validate({ expected_version: 0, quantity: 1 }, UpdateOrderItemDto),
    ).resolves.toMatchObject({ quantity: 1 });
    for (const edit of [
      { expected_version: 0 },
      { expected_version: 0, quantity: null },
      { expected_version: '0', notes: null },
      { expected_version: -1, notes: null },
      { expected_version: 0, item_name: 'Injected' },
    ])
      await expect(validate(edit, UpdateOrderItemDto)).rejects.toMatchObject({ status: 400 });
  });

  it('requires a real calendar day and exact declared query fields', async () => {
    await expect(
      validate(
        { date: '2024-02-29', request_id: requestId.toUpperCase() },
        ListOrdersQueryDto,
        'query',
      ),
    ).resolves.toMatchObject({ date: '2024-02-29', request_id: requestId, page: 1, limit: 20 });
    for (const query of [
      { date: '2023-02-29' },
      { date: '2026-04-31' },
      { date: '2026-12-11T00:00:00Z' },
      { date: '2026-1-01' },
      { date: ['2026-12-11'] },
      { status: 'preparing' },
      { source: 'pos' },
      { request_id: '78db267b-b070-1dc8-bf6a-df59ce9c1c5a' },
    ])
      await expect(validate(query, ListOrdersQueryDto, 'query')).rejects.toMatchObject({
        status: 400,
      });
  });
});
