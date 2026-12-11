import { IsIn, IsInt, Max, Min } from 'class-validator';
import { ORDER_STATUS } from '../order.constants';

export class ConfirmOrderDto {
  @IsInt()
  @Min(0)
  @Max(Number.MAX_SAFE_INTEGER)
  declare expected_version: number;

  @IsIn([ORDER_STATUS.CONFIRMED])
  declare status: typeof ORDER_STATUS.CONFIRMED;
}
