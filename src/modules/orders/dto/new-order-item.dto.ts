import { Transform } from 'class-transformer';
import { IsInt, IsMongoId, IsString, Max, Min, ValidateIf } from 'class-validator';
import { CodePointLength } from 'src/infrastructure/validation/code-point-length';
import { MAX_ORDER_ITEM_QUANTITY, MIN_ORDER_ITEM_QUANTITY, ORDER_LIMITS } from '../order.constants';

export class NewOrderItemDto {
  @Transform(({ value }: { value: unknown }): unknown =>
    typeof value === 'string' ? value.toLowerCase() : value,
  )
  @IsMongoId()
  declare menu_item_id: string;

  @IsInt()
  @Min(MIN_ORDER_ITEM_QUANTITY)
  @Max(MAX_ORDER_ITEM_QUANTITY)
  declare quantity: number;

  @ValidateIf((_object: unknown, value: unknown): boolean => value !== undefined && value !== null)
  @IsString()
  @CodePointLength(0, ORDER_LIMITS.notes)
  declare notes?: string | null;
}
