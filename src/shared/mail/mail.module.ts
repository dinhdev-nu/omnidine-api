import { Module } from '@nestjs/common';
import { EmailModule } from 'src/infrastructure/email/email.module';
import { MailService } from './mail.service';

@Module({
  imports: [EmailModule],
  providers: [MailService],
  exports: [MailService],
})
export class MailModule {}
