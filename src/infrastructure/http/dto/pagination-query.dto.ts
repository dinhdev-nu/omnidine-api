import { Transform } from 'class-transformer';
import type { TransformFnParams } from 'class-transformer';
import { IsInt, Max, Min } from 'class-validator';

function queryInteger({ value }: TransformFnParams): unknown {
  const input: unknown = value;
  return typeof input === 'string' && /^[1-9][0-9]*$/.test(input) ? Number(input) : input;
}

export class PaginationQueryDto {
  @Transform(queryInteger)
  @IsInt()
  @Min(1)
  @Max(Number.MAX_SAFE_INTEGER)
  page: number = 1;

  @Transform(queryInteger)
  @IsInt()
  @Min(1)
  @Max(100)
  limit: number = 20;
}
