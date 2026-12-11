import { Module } from '@nestjs/common';
import { AppConfigService } from 'src/config/config.service';
import { EmailTransportKind } from 'src/config/configs/mail.config';
import { EMAIL_TRANSPORT } from './email-transport.types';
import type { EmailTransport } from './email-transport.types';
import { InboxEmailTransport } from './inbox-email.transport';
import { SendgridEmailTransport } from './sendgrid-email.transport';

@Module({
  providers: [
    InboxEmailTransport,
    SendgridEmailTransport,
    {
      provide: EMAIL_TRANSPORT,
      inject: [AppConfigService, InboxEmailTransport, SendgridEmailTransport],
      useFactory: (
        config: AppConfigService,
        inbox: InboxEmailTransport,
        sendgrid: SendgridEmailTransport,
      ): EmailTransport =>
        config.mail.transport === EmailTransportKind.SENDGRID
          ? sendgrid
          : inbox,
    },
  ],
  exports: [EMAIL_TRANSPORT],
})
export class EmailModule {}
