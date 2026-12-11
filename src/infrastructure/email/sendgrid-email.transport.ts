import { Injectable } from '@nestjs/common';
import { MailService as SendGridClient } from '@sendgrid/mail';
import { AppConfigService } from 'src/config/config.service';
import { EmailTransportKind } from 'src/config/configs/mail.config';
import type { EmailMessage, EmailTransport } from './email-transport.types';

@Injectable()
export class SendgridEmailTransport implements EmailTransport {
  private readonly client = new SendGridClient();

  constructor(private readonly config: AppConfigService) {}

  async send(message: EmailMessage): Promise<void> {
    if (this.config.mail.transport !== EmailTransportKind.SENDGRID) {
      throw new Error('SendGrid email transport is not selected');
    }
    const { sendgridApiKey, sendgridSender } = this.config.mail;
    if (!sendgridApiKey || !sendgridSender) {
      throw new Error('SendGrid transport requires its API key and sender');
    }
    this.client.setApiKey(sendgridApiKey);
    this.client.setTimeout(10_000);
    await this.client.send({ ...message, from: sendgridSender });
  }
}
