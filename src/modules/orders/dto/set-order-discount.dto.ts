import { Transform } from 'class-transformer';
import { IsIn, IsInt, IsString, Max, Min, ValidateBy } from 'class-validator';
import { CodePointLength } from 'src/infrastructure/validation/code-point-length';
import { rateUnits } from '../domain/order-totals';
import { ORDER_DISCOUNT_TYPE, ORDER_LIMITS } from '../order.constants';
import type { OrderDiscountType } from '../order.constants';

export class SetOrderDiscountDto {
  @IsInt()
  @Min(0)
  @Max(Number.MAX_SAFE_INTEGER)
  declare expected_version: number;

  @IsIn(Object.values(ORDER_DISCOUNT_TYPE))
  declare type: OrderDiscountType;

  @ValidateBy({
    name: 'orderDiscountValue',
    validator: {
      validate: (value: unknown, args): boolean => {
        const object: unknown = args?.object;
        if (
          typeof value !== 'number' ||
          typeof object !== 'object' ||
          object === null ||
          !('type' in object)
        )
          return false;
        if (object.type === ORDER_DISCOUNT_TYPE.NONE) return value === 0;
        if (object.type === ORDER_DISCOUNT_TYPE.FIXED)
          return Number.isSafeInteger(value) && value >= 0;
        return object.type === ORDER_DISCOUNT_TYPE.PERCENT && rateUnits(value, true) !== undefined;
      },
      defaultMessage: (): string => 'Discount value must match the selected discount type.',
    },
  })
  declare value: number;

  @Transform(({ value }: { value: unknown }): unknown =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @CodePointLength(1, ORDER_LIMITS.reason)
  declare reason: string;
}
