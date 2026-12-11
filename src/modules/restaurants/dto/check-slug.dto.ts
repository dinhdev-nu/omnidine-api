import { IsString, Matches } from 'class-validator';
import { CodePointLength } from 'src/infrastructure/validation/code-point-length';
import { RESTAURANT_LIMITS, RESTAURANT_SLUG_PATTERN } from '../restaurant.constants';

export class CheckSlugDto {
  @IsString()
  @CodePointLength(RESTAURANT_LIMITS.slugMin, RESTAURANT_LIMITS.slugMax)
  @Matches(RESTAURANT_SLUG_PATTERN)
  declare slug: string;
}
