import { IsInt, IsString, Max, Min, ValidateBy, ValidateIf } from 'class-validator';
import { CodePointLength } from 'src/infrastructure/validation/code-point-length';
import { MAX_ORDER_ITEM_QUANTITY, MIN_ORDER_ITEM_QUANTITY, ORDER_LIMITS } from '../order.constants';

export class UpdateOrderItemDto {
  @IsInt()
  @Min(0)
  @Max(Number.MAX_SAFE_INTEGER)
  @ValidateBy({
    name: 'orderItemChanges',
    validator: {
      validate: (_value: unknown, args): boolean => {
        const object: unknown = args?.object;
        return (
          typeof object === 'object' &&
          object !== null &&
          (('quantity' in object && object.quantity !== undefined) ||
            ('notes' in object && object.notes !== undefined))
        );
      },
      defaultMessage: (): string => 'At least one item field is required.',
    },
  })
  declare expected_version: number;

  @ValidateIf((_object: unknown, value: unknown): boolean => value !== undefined)
  @IsInt()
  @Min(MIN_ORDER_ITEM_QUANTITY)
  @Max(MAX_ORDER_ITEM_QUANTITY)
  declare quantity?: number;

  @ValidateIf((_object: unknown, value: unknown): boolean => value !== undefined && value !== null)
  @IsString()
  @CodePointLength(0, ORDER_LIMITS.notes)
  declare notes?: string | null;
}
