import type {
  PaymentDetailResponse,
  PaymentListResponse,
} from './payment-response.types';

// Payment caches store the API projection, not the Mongo record.
export type CachedPaymentDetail = PaymentDetailResponse;
export type CachedPaymentList = PaymentListResponse;

export interface CachedPendingPayment {
  amount: number;
  payment_number: string;
  expires_at: string | null;
  payment_url: string | null;
  qr_code_url: string | null;
}
