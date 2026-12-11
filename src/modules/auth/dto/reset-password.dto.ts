import { IsString, Length } from 'class-validator';
import { Password } from './credential-validation';
export class ResetPasswordDto {
  @IsString()
  @Length(32, 2048)
  declare reset_grant: string;
  @Password()
  declare new_password: string;
}
