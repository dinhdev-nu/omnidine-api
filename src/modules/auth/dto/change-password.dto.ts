import { Password } from './credential-validation';
export class ChangePasswordDto {
  @Password()
  declare current_password: string;
  @Password()
  declare new_password: string;
}
