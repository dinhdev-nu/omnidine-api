import { Transform } from 'class-transformer';
import { IsString } from 'class-validator';
import { CodePointLength } from 'src/infrastructure/validation/code-point-length';
import { USER_PROFILE_LIMITS } from 'src/modules/users/user.constants';
import { EmailDto } from './email.dto';
import { Password } from './credential-validation';

export class RegisterDto extends EmailDto {
  @Password()
  declare password: string;

  @Transform(({ value }: { value: unknown }): unknown =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @CodePointLength(1, USER_PROFILE_LIMITS.fullName)
  declare full_name: string;
}
