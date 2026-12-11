import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsInt,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';
import { MAX_ORDER_REQUEST_ITEMS } from '../order.constants';
import { NewOrderItemDto } from './new-order-item.dto';

export class AddOrderItemsDto {
  @IsInt()
  @Min(0)
  @Max(Number.MAX_SAFE_INTEGER)
  declare expected_version: number;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_ORDER_REQUEST_ITEMS)
  @ValidateNested({ each: true })
  @Type(() => NewOrderItemDto)
  declare items: NewOrderItemDto[];
}
