import { IsBoolean } from 'class-validator';

export class PublishRestaurantDto {
  @IsBoolean()
  declare is_published: boolean;
}
