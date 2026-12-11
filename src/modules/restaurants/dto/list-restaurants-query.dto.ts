import { IsIn, ValidateIf } from 'class-validator';
import { PaginationQueryDto } from 'src/infrastructure/http/dto/pagination-query.dto';

export class ListRestaurantsQueryDto extends PaginationQueryDto {
  @ValidateIf((_object: unknown, value: unknown): boolean => value !== undefined)
  @IsIn(['exclude', 'only', 'all'])
  archived: 'exclude' | 'only' | 'all' = 'exclude';
}
