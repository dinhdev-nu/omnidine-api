import { Inject, Injectable } from '@nestjs/common';
import { readFileSync, existsSync } from 'fs';
import { join } from 'path';
import { EMAIL_TRANSPORT } from 'src/infrastructure/email/email-transport.types';
import type { EmailTransport } from 'src/infrastructure/email/email-transport.types';

@Injectable()
export class MailService {
  constructor(
    @Inject(EMAIL_TRANSPORT) private readonly transport: EmailTransport,
  ) {}

  async sendOtpMail(to: string, subject: string, otp: string): Promise<void> {
    const html = this.getTemplate('otp.template.html').replace('{{.otp}}', otp);
    await this.transport.send({ to, subject, html });
  }

  private getTemplate(templateName: string): string {
    const candidatePaths = [
      join(__dirname, 'templates', templateName),
      join(process.cwd(), 'dist', 'shared', 'mail', 'templates', templateName),
      join(process.cwd(), 'src', 'shared', 'mail', 'templates', templateName),
    ];

    for (const templatePath of candidatePaths) {
      if (existsSync(templatePath)) {
        return readFileSync(templatePath, 'utf-8');
      }
    }

    throw new Error(`Email template "${templateName}" not found`);
  }
}
