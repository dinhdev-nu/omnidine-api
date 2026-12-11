import { IsBoolean } from 'class-validator';

export class SetItemAvailabilityDto {
  @IsBoolean()
  declare is_available: boolean;
}
