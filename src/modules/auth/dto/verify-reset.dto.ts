import { IsString, Length, Matches } from 'class-validator';
export class VerifyResetDto {
  @IsString()
  @Length(32, 2048)
  declare session_token: string;
  @IsString()
  @Matches(/^\d{6}$/u)
  declare otp: string;
}
