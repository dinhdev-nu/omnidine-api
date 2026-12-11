import { IsIn, IsInt, Max, Min } from 'class-validator';
import { ORDER_ITEM_STATUS } from '../order.constants';

export class ProgressOrderItemDto {
  @IsInt()
  @Min(0)
  @Max(Number.MAX_SAFE_INTEGER)
  declare expected_version: number;

  @IsIn([ORDER_ITEM_STATUS.PREPARING, ORDER_ITEM_STATUS.READY, ORDER_ITEM_STATUS.SERVED])
  declare status:
    | typeof ORDER_ITEM_STATUS.PREPARING
    | typeof ORDER_ITEM_STATUS.READY
    | typeof ORDER_ITEM_STATUS.SERVED;
}
