import { Transform } from 'class-transformer';
import { IsString, Length } from 'class-validator';
import { EmailDto } from './email.dto';
import { Password } from './credential-validation';

export class RegisterDto extends EmailDto {
  @Password()
  declare password: string;

  @Transform(({ value }: { value: unknown }): unknown =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @Length(1, 120)
  declare full_name: string;
}
