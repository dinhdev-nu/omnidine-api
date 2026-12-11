import { IsBoolean } from 'class-validator';

export class SetTableActiveDto {
  @IsBoolean()
  declare is_active: boolean;
}
