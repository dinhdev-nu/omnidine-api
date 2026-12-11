import { IsString, Matches } from 'class-validator';
import { EmailDto } from './email.dto';

export class VerifyEmailDto extends EmailDto {
  @IsString()
  @Matches(/^\d{6}$/u)
  declare otp: string;
}
