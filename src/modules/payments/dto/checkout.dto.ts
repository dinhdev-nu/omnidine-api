import { Transform } from 'class-transformer';
import {
  Equals,
  IsBoolean,
  IsIn,
  IsInt,
  IsString,
  IsUUID,
  Max,
  Min,
  ValidateIf,
} from 'class-validator';
import { CodePointLength } from 'src/infrastructure/validation/code-point-length';
import { PAYMENT_LIMITS, PAYMENT_METHOD } from '../payment.constants';

abstract class CheckoutIntentDto {
  @Transform(({ value }: { value: unknown }): unknown =>
    typeof value === 'string' ? value.toLowerCase() : value,
  )
  @IsUUID('4')
  declare idempotency_key: string;

  @IsInt()
  @Min(0)
  @Max(Number.MAX_SAFE_INTEGER)
  declare expected_version: number;

  @IsInt()
  @Min(1)
  @Max(Number.MAX_SAFE_INTEGER)
  declare expected_total: number;

  @ValidateIf((_object: unknown, value: unknown): boolean => value !== undefined && value !== null)
  @IsString()
  @CodePointLength(0, PAYMENT_LIMITS.notes)
  declare notes?: string | null;
}

export class CashCheckoutDto extends CheckoutIntentDto {
  @IsIn([PAYMENT_METHOD.CASH])
  declare method: typeof PAYMENT_METHOD.CASH;

  @IsInt()
  @Min(1)
  @Max(Number.MAX_SAFE_INTEGER)
  declare cash_tendered: number;
}

export class BankCheckoutDto extends CheckoutIntentDto {
  @IsIn([PAYMENT_METHOD.BANKING_TRANSFER])
  declare method: typeof PAYMENT_METHOD.BANKING_TRANSFER;

  @Transform(({ value }: { value: unknown }): unknown =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @CodePointLength(1, PAYMENT_LIMITS.referenceNumber)
  declare reference_number: string;

  @IsBoolean()
  @Equals(true)
  declare confirmed_received: true;
}

export type CheckoutDto = CashCheckoutDto | BankCheckoutDto;
