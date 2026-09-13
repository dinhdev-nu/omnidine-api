import type {
  OrderPaymentStatus,
  OrderStatus,
} from '../../order/schemas/order.schema';
import type { PaymentMethod, PaymentStatus } from '../schemas/payment.schema';

export interface PaymentListItemResponse {
  id: string;
  payment_number: string;
  amount: number;
  method: PaymentMethod;
  status: PaymentStatus;
  reference_number: string | null;
  cash_tendered: number | null;
  change_amount: number;
  refunded_amount: number;
  processed_by: string | null;
  processed_at: string | null;
  expires_at: string | null;
  created_at: string;
}

export interface PaymentDetailResponse extends PaymentListItemResponse {
  refund_reason: string | null;
  refunded_at: string | null;
  gateway_response: Record<string, unknown> | null;
}

export interface CreatePaymentResponse
  extends Omit<PaymentListItemResponse, 'refunded_amount'> {
  order_id: string | null;
  payment_url: string | null;
  qr_code_url: string | null;
  order_payment_status: OrderPaymentStatus | null;
  idempotent: boolean;
}

export interface OrderPaymentSummary {
  net_paid: number;
  total_refunded: number;
  remaining_amount: number;
  order_payment_status: OrderPaymentStatus;
}

export interface PaymentListResponse {
  payments: PaymentListItemResponse[];
  summary: OrderPaymentSummary;
}

export interface RefundPaymentResponse {
  payment_id: string;
  refunded_amount: number;
  payment_status: PaymentStatus;
  refunded_at: string | null;
  order_payment_status: OrderPaymentStatus;
  order_status: OrderStatus;
}
