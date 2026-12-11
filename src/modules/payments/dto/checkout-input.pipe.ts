import { Injectable } from '@nestjs/common';
import type { PipeTransform } from '@nestjs/common';
import { ERROR_CODES } from 'src/infrastructure/http/constants/error-codes';
import { ApiException } from 'src/infrastructure/http/exceptions/api.exception';
import { createValidationPipe } from 'src/infrastructure/http/pipes/strict-validation.pipe';
import { PAYMENT_METHOD } from '../payment.constants';
import { BankCheckoutDto, CashCheckoutDto } from './checkout.dto';
import type { CheckoutDto } from './checkout.dto';

function invalidCheckout(): ApiException {
  return new ApiException(400, ERROR_CODES.VALIDATION, 'Invalid checkout payload.', {
    reason: 'INVALID_PAYLOAD',
  });
}

@Injectable()
export class CheckoutInputPipe implements PipeTransform<unknown, Promise<CheckoutDto>> {
  private readonly validation = createValidationPipe();

  async transform(value: unknown): Promise<CheckoutDto> {
    if (typeof value !== 'object' || value === null || Array.isArray(value) || !('method' in value))
      throw invalidCheckout();
    // A union emits Object metadata; select its strict runtime schema before the checkout workflow.
    const metatype =
      value.method === PAYMENT_METHOD.CASH
        ? CashCheckoutDto
        : value.method === PAYMENT_METHOD.BANKING_TRANSFER
          ? BankCheckoutDto
          : undefined;
    if (!metatype) throw invalidCheckout();
    const result: unknown = await this.validation.transform(value, { type: 'body', metatype });
    if (!(result instanceof CashCheckoutDto) && !(result instanceof BankCheckoutDto))
      throw invalidCheckout();
    return result;
  }
}
