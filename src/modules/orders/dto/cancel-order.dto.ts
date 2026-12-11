import { Transform } from 'class-transformer';
import { IsInt, IsString, Max, Min } from 'class-validator';
import { CodePointLength } from 'src/infrastructure/validation/code-point-length';
import { ORDER_LIMITS } from '../order.constants';

export class CancelOrderDto {
  @IsInt()
  @Min(0)
  @Max(Number.MAX_SAFE_INTEGER)
  declare expected_version: number;

  @Transform(({ value }: { value: unknown }): unknown =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @CodePointLength(1, ORDER_LIMITS.reason)
  declare cancel_reason: string;
}
