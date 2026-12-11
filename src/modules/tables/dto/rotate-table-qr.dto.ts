import { Transform } from 'class-transformer';
import { IsUUID } from 'class-validator';

export class RotateTableQrDto {
  @Transform(({ value }: { value: unknown }): unknown =>
    typeof value === 'string' ? value.toLowerCase() : value,
  )
  @IsUUID('4')
  declare expected_qr_code: string;
}
