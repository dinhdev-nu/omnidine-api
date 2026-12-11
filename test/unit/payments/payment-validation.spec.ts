import { createValidationPipe } from 'src/infrastructure/http/pipes/strict-validation.pipe';
import { CheckoutInputPipe } from 'src/modules/payments/dto/checkout-input.pipe';
import { BankCheckoutDto, CashCheckoutDto } from 'src/modules/payments/dto/checkout.dto';
import { ListPaymentsQueryDto } from 'src/modules/payments/dto/list-payments-query.dto';

const idempotencyKey = '78db267b-b070-4dc8-bf6a-df59ce9c1c5a';
const orderId = '664f1a2b3c4d5e6f7a8b9401';
const intent = { idempotency_key: idempotencyKey, expected_version: 0, expected_total: 100000 };
const cash = { ...intent, method: 'cash', cash_tendered: 100000 };
const bank = {
  ...intent,
  method: 'banking_transfer',
  reference_number: 'VCB-20261211-001',
  confirmed_received: true,
};

async function validateQuery(input: unknown): Promise<unknown> {
  const result: unknown = await createValidationPipe().transform(input, {
    type: 'query',
    metatype: ListPaymentsQueryDto,
  });
  return result;
}

describe('Payment runtime input contracts', () => {
  const checkout = new CheckoutInputPipe();

  it('selects the concrete cash or bank schema and rejects even null fields from the other branch', async () => {
    await expect(checkout.transform(cash)).resolves.toBeInstanceOf(CashCheckoutDto);
    await expect(checkout.transform(bank)).resolves.toBeInstanceOf(BankCheckoutDto);
    for (const payload of [
      null,
      [],
      intent,
      { ...cash, method: 'card' },
      { ...cash, reference_number: null },
      { ...cash, confirmed_received: null },
      { ...bank, cash_tendered: null },
      { ...cash, processed_by_user_id: orderId },
    ])
      await expect(checkout.transform(payload)).rejects.toMatchObject({ status: 400 });
  });

  it('normalizes UUID casing while preserving the UUIDv4 identity requirement', async () => {
    await expect(
      checkout.transform({ ...cash, idempotency_key: idempotencyKey.toUpperCase() }),
    ).resolves.toMatchObject({ idempotency_key: idempotencyKey });
    for (const key of [
      '78db267b-b070-1dc8-bf6a-df59ce9c1c5a',
      ` ${idempotencyKey}`,
      idempotencyKey.replaceAll('-', ''),
      null,
    ])
      await expect(checkout.transform({ ...cash, idempotency_key: key })).rejects.toMatchObject({
        status: 400,
      });
  });

  it('counts notes in Unicode code points and distinguishes omitted notes from nullable notes', async () => {
    const notes = '😀'.repeat(2000);
    await expect(checkout.transform(cash)).resolves.not.toHaveProperty('notes');
    for (const value of [null, '', notes])
      await expect(checkout.transform({ ...cash, notes: value })).resolves.toMatchObject({
        notes: value,
      });
    for (const value of [`${notes}😀`, 0])
      await expect(checkout.transform({ ...cash, notes: value })).rejects.toMatchObject({
        status: 400,
      });
  });

  it('trims a 120-code-point bank reference and requires explicit boolean receipt confirmation', async () => {
    const reference = '😀'.repeat(120);
    await expect(
      checkout.transform({ ...bank, reference_number: ` ${reference} ` }),
    ).resolves.toMatchObject({ reference_number: reference, confirmed_received: true });
    for (const extra of [
      { reference_number: '   ' },
      { reference_number: `${reference}😀` },
      { reference_number: null },
      { confirmed_received: false },
      { confirmed_received: 'true' },
      { confirmed_received: null },
      { confirmed_received: undefined },
    ])
      await expect(checkout.transform({ ...bank, ...extra })).rejects.toMatchObject({
        status: 400,
      });
  });

  it('accepts safe integer boundaries without coercing versions or monetary intent', async () => {
    for (const values of [
      { expected_version: 0, expected_total: 1, cash_tendered: 1 },
      {
        expected_version: Number.MAX_SAFE_INTEGER,
        expected_total: Number.MAX_SAFE_INTEGER,
        cash_tendered: Number.MAX_SAFE_INTEGER,
      },
    ])
      await expect(checkout.transform({ ...cash, ...values })).resolves.toMatchObject(values);
    for (const extra of [
      { expected_version: -1 },
      { expected_version: 1.5 },
      { expected_version: Number.MAX_SAFE_INTEGER + 1 },
      { expected_version: '0' },
      { expected_version: null },
      { expected_total: 0 },
      { expected_total: 1.5 },
      { expected_total: Number.MAX_SAFE_INTEGER + 1 },
      { expected_total: '100000' },
      { expected_total: null },
      { cash_tendered: 0 },
      { cash_tendered: Number.MAX_SAFE_INTEGER + 1 },
    ])
      await expect(checkout.transform({ ...cash, ...extra })).rejects.toMatchObject({
        status: 400,
      });
  });

  it('accepts only declared payment filters and real calendar days with normalized order IDs', async () => {
    await expect(
      validateQuery({
        date: '2024-02-29',
        order_id: orderId.toUpperCase(),
        method: 'banking_transfer',
      }),
    ).resolves.toMatchObject({
      date: '2024-02-29',
      order_id: orderId,
      method: 'banking_transfer',
      page: 1,
      limit: 20,
    });
    for (const query of [
      { date: '2023-02-29' },
      { date: '2026-04-31' },
      { date: '2026-12-11T00:00:00Z' },
      { date: '2026-1-01' },
      { date: ['2026-12-11'] },
      { date: null },
      { method: 'card' },
      { order_id: null },
      { status: 'completed' },
    ])
      await expect(validateQuery(query)).rejects.toMatchObject({ status: 400 });
  });
});
