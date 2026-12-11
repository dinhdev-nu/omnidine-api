import { Injectable } from '@nestjs/common';
import type { OnApplicationShutdown } from '@nestjs/common';
import { createTransport } from 'nodemailer';
import type { Transporter } from 'nodemailer';
import type SMTPTransport from 'nodemailer/lib/smtp-transport';
import { AppConfigService } from 'src/config/config.service';
import {
  EmailTransportKind,
  INBOX_SMTP_HOSTS,
} from 'src/config/configs/mail.config';
import type { EmailMessage, EmailTransport } from './email-transport.types';

@Injectable()
export class InboxEmailTransport
  implements EmailTransport, OnApplicationShutdown
{
  private readonly client: Transporter<SMTPTransport.SentMessageInfo>;

  constructor(private readonly config: AppConfigService) {
    const mail = config.mail;
    this.client = createTransport({
      host: mail.host,
      port: mail.port,
      secure: false,
      ignoreTLS: true,
      connectionTimeout: 5_000,
      greetingTimeout: 5_000,
      socketTimeout: 10_000,
      disableFileAccess: true,
      disableUrlAccess: true,
    });
  }

  async send(message: EmailMessage): Promise<void> {
    if (this.config.mail.transport !== EmailTransportKind.INBOX) {
      throw new Error('Inbox email transport is not selected');
    }
    if (!INBOX_SMTP_HOSTS.includes(this.config.mail.host)) {
      throw new Error('Inbox transport requires a local SMTP inbox host');
    }
    const result = await this.client.sendMail({
      ...message,
      from: this.config.mail.from,
    });
    if (result.rejected.length > 0 || result.accepted.length === 0) {
      throw new Error('Local SMTP inbox did not accept the email');
    }
  }

  onApplicationShutdown(): void {
    this.client.close();
  }
}
