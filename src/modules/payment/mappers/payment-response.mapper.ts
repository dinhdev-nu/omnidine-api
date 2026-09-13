import { toJsonValue } from 'src/common/utils/json.util';
import type { PaymentReadModel } from '../schemas/payment.schema';
import type { OrderPaymentStatus } from '../../order/schemas/order.schema';
import type {
  CreatePaymentResponse,
  PaymentListItemResponse,
  PaymentDetailResponse,
} from '../types/payment-response.types';

export function toCreatePaymentResponse(
  payment: PaymentReadModel,
  orderPaymentStatus?: OrderPaymentStatus | null,
  idempotent = false,
  paymentUrl?: string | null,
  qrCodeUrl?: string | null,
): CreatePaymentResponse {
  return toJsonValue({
    id: payment._id.toString(),
    payment_number: payment.payment_number,
    order_id: payment.order_id.toString(),
    amount: payment.amount,
    cash_tendered: payment.cash_tendered ?? null,
    change_amount: payment.change_amount,
    method: payment.method,
    status: payment.status,
    reference_number: payment.reference_number,
    processed_by: payment.processed_by?.toString() ?? null,
    processed_at: payment.processed_at,
    expires_at: payment.expires_at ?? null,
    payment_url: paymentUrl ?? null,
    qr_code_url: qrCodeUrl ?? null,
    order_payment_status: orderPaymentStatus ?? null,
    created_at: payment.created_at,
    idempotent,
  });
}

export function toPaymentListItem(
  payment: PaymentReadModel,
): PaymentListItemResponse {
  return toJsonValue({
    id: payment._id.toString(),
    payment_number: payment.payment_number,
    amount: payment.amount,
    method: payment.method,
    status: payment.status,
    reference_number: payment.reference_number,
    cash_tendered: payment.cash_tendered ?? null,
    change_amount: payment.change_amount,
    refunded_amount: payment.refunded_amount,
    processed_by: payment.processed_by?.toString() ?? null,
    processed_at: payment.processed_at,
    expires_at: payment.expires_at ?? null,
    created_at: payment.created_at,
  });
}

export function toPaymentDetailItem(
  payment: PaymentReadModel,
  includeGatewayResponse = false,
): PaymentDetailResponse {
  return toJsonValue({
    ...toPaymentListItem(payment),
    refund_reason: payment.refund_reason,
    refunded_at: payment.refunded_at,
    gateway_response: includeGatewayResponse ? payment.gateway_response : null,
  });
}
