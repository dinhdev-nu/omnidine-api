import type {
  ListOrdersResponseDto,
  OrderPersistedResponseDto,
} from '../dto/order.dto';

export type CachedOrder = OrderPersistedResponseDto;
export type CachedOrderList = ListOrdersResponseDto;
export interface CachedActiveOrder {
  order_id?: string;
}
