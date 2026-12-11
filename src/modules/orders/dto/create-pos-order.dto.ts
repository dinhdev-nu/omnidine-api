import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsIn,
  IsString,
  IsUUID,
  isMongoId,
  ValidateBy,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { CodePointLength } from 'src/infrastructure/validation/code-point-length';
import { MAX_ORDER_REQUEST_ITEMS, ORDER_LIMITS, ORDER_TYPE } from '../order.constants';
import type { OrderType } from '../order.constants';
import { NewOrderItemDto } from './new-order-item.dto';

export class CreatePosOrderDto {
  @Transform(({ value }: { value: unknown }): unknown =>
    typeof value === 'string' ? value.toLowerCase() : value,
  )
  @IsUUID('4')
  declare request_id: string;

  @IsIn(Object.values(ORDER_TYPE))
  declare order_type: OrderType;

  @Transform(({ value }: { value: unknown }): unknown =>
    typeof value === 'string' ? value.toLowerCase() : value,
  )
  @ValidateBy({
    name: 'orderTableBinding',
    validator: {
      validate: (value: unknown, args): boolean => {
        const object: unknown = args?.object;
        if (typeof object !== 'object' || object === null || !('order_type' in object))
          return false;
        return object.order_type === ORDER_TYPE.DINE_IN
          ? typeof value === 'string' && isMongoId(value)
          : object.order_type === ORDER_TYPE.TAKEAWAY && value === undefined;
      },
      defaultMessage: (): string => 'A table is required only for dine-in orders.',
    },
  })
  declare table_id?: string;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_ORDER_REQUEST_ITEMS)
  @ValidateNested({ each: true })
  @Type(() => NewOrderItemDto)
  declare items: NewOrderItemDto[];

  @ValidateIf((_object: unknown, value: unknown): boolean => value !== undefined && value !== null)
  @IsString()
  @CodePointLength(0, ORDER_LIMITS.notes)
  declare notes?: string | null;

  @ValidateIf((_object: unknown, value: unknown): boolean => value !== undefined && value !== null)
  @IsString()
  @CodePointLength(0, ORDER_LIMITS.customerName)
  declare customer_name?: string | null;

  @ValidateIf((_object: unknown, value: unknown): boolean => value !== undefined && value !== null)
  @IsString()
  @CodePointLength(0, ORDER_LIMITS.customerPhone)
  declare customer_phone?: string | null;
}
