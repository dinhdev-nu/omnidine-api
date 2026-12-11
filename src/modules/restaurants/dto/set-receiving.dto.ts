import { IsBoolean } from 'class-validator';

export class SetReceivingDto {
  @IsBoolean()
  declare accepts_orders: boolean;
}
