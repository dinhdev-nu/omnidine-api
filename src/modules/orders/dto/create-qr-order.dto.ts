import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsString,
  IsUUID,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { CodePointLength } from 'src/infrastructure/validation/code-point-length';
import { MAX_ORDER_REQUEST_ITEMS, ORDER_LIMITS } from '../order.constants';
import { NewOrderItemDto } from './new-order-item.dto';

export class CreateQrOrderDto {
  @Transform(({ value }: { value: unknown }): unknown =>
    typeof value === 'string' ? value.toLowerCase() : value,
  )
  @IsUUID('4')
  declare request_id: string;

  @Transform(({ value }: { value: unknown }): unknown =>
    typeof value === 'string' ? value.toLowerCase() : value,
  )
  @IsUUID('4')
  declare qr_code: string;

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
}
