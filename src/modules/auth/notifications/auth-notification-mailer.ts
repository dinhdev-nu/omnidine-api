import { Inject, Injectable } from '@nestjs/common';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { EMAIL_TRANSPORT } from 'src/infrastructure/email/email-transport.types';
import type { EmailTransport } from 'src/infrastructure/email/email-transport.types';
import type { AuthNotificationPurpose } from './auth-notification-job.types';

@Injectable()
export class AuthNotificationMailer {
  constructor(@Inject(EMAIL_TRANSPORT) private readonly transport: EmailTransport) {}

  async sendOtpMail(to: string, purpose: AuthNotificationPurpose, otp: string): Promise<void> {
    const subject = purpose === 'email_verification' ? 'Verify your email' : 'Reset your password';
    const template = await readFile(
      join(
        __dirname,
        'templates',
        purpose === 'email_verification' ? 'verify-email.html' : 'reset-password.html',
      ),
      'utf8',
    );
    const html = template.replace('{{.otp}}', otp);
    await this.transport.send({ to, subject, html });
  }
}
