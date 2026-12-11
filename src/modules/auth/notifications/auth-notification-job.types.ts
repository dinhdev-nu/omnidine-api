export const AUTH_NOTIFICATION_QUEUE = 'auth_notifications';
export const AUTH_NOTIFICATION_JOB = 'send_auth_email';
export type AuthNotificationPurpose = 'email_verification' | 'password_reset';
export interface AuthNotificationJobData {
  purpose: AuthNotificationPurpose;
  challengeId: string;
  userId: string;
  email: string;
  otp: string;
  expiresAt: number;
}
