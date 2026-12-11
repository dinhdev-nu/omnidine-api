import { Inject, Injectable } from '@nestjs/common';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { EMAIL_TRANSPORT } from 'src/infrastructure/email/email-transport.types';
import type { EmailTransport } from 'src/infrastructure/email/email-transport.types';

@Injectable()
export class AuthNotificationMailer {
  constructor(@Inject(EMAIL_TRANSPORT) private readonly transport: EmailTransport) {}

  async sendOtpMail(to: string, subject: string, otp: string): Promise<void> {
    const template = await readFile(join(__dirname, 'templates', 'verify-email.html'), 'utf8');
    const html = template.replace('{{.otp}}', otp);
    await this.transport.send({ to, subject, html });
  }
}
