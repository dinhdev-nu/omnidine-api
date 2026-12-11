import { IsBoolean, ValidateIf } from 'class-validator';
import { EmailDto } from './email.dto';
import { Password } from './credential-validation';

export class LoginDto extends EmailDto {
  @Password()
  declare password: string;

  @ValidateIf((_object: unknown, value: unknown): boolean => value !== undefined)
  @IsBoolean()
  declare remember_me?: boolean;
}
