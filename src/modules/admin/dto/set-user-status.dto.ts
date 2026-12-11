import { Transform } from 'class-transformer';
import { IsIn, IsString } from 'class-validator';
import { CodePointLength } from 'src/infrastructure/validation/code-point-length';

export class SetUserStatusDto {
  @IsIn(['lock', 'unlock'])
  declare action: 'lock' | 'unlock';

  @Transform(({ value }: { value: unknown }): unknown =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @CodePointLength(1, 500)
  declare reason: string;
}
