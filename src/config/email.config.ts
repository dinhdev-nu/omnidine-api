import { registerAs } from '@nestjs/config';

export enum EmailTransportKind {
  INBOX = 'inbox',
  SENDGRID = 'sendgrid',
}

export const DEFAULT_EMAIL_FROM = 'no-reply@omnidine.test';
export const DEFAULT_INBOX_HOST = '127.0.0.1';
export const DEFAULT_INBOX_PORT = 1025;
export const INBOX_SMTP_HOSTS = [
  'localhost',
  '127.0.0.1',
  '::1',
  'mailpit',
  'mailpit-demo',
  'mailpit-test',
];

export interface IMailConfig {
  transport: EmailTransportKind;
  from: string;
  host: string;
  port: number;
  sendgridSender?: string;
  sendgridApiKey?: string;
}

export default registerAs(
  'mail',
  (): IMailConfig => ({
    transport:
      process.env.EMAIL_TRANSPORT === EmailTransportKind.SENDGRID
        ? EmailTransportKind.SENDGRID
        : EmailTransportKind.INBOX,
    from: process.env.EMAIL_FROM ?? DEFAULT_EMAIL_FROM,
    host: process.env.SMTP_HOST ?? DEFAULT_INBOX_HOST,
    port: Number(process.env.SMTP_PORT ?? DEFAULT_INBOX_PORT),
    sendgridSender: process.env.SENDGRID_SENDER,
    sendgridApiKey: process.env.SENDGRID_API_KEY,
  }),
);
