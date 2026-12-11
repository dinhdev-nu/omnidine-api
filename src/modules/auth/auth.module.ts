import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { BullModule } from '@nestjs/bullmq';
import { EmailModule } from 'src/infrastructure/email/email.module';
import { NoQueryGuard } from 'src/infrastructure/http/guards/no-query.guard';
import { QueueModule } from 'src/infrastructure/queue/queue.module';
import { ThrottlingModule } from 'src/infrastructure/throttling/throttling.module';
import { UsersPersistenceModule } from 'src/modules/users/persistence/users-persistence.module';
import { AuthPersistenceModule } from './persistence/auth-persistence.module';
import { AuthService } from './auth.service';
import { AuthController } from './auth.controller';
import { AuthTokenService } from './auth-token.service';
import { AccountSessionGuard } from './guards/account-session.guard';
import { CookieOriginGuard } from './guards/cookie-origin.guard';
import { SystemRoleGuard } from './guards/system-role.guard';
import { EmailVerificationStore } from './challenges/email-verification.store';
import { PasswordResetStore } from './challenges/password-reset.store';
import { AuthNotificationMailer } from './notifications/auth-notification-mailer';
import { AuthNotificationProducer } from './notifications/auth-notification.producer';
import { AuthNotificationProcessor } from './notifications/auth-notification.processor';
import { AUTH_NOTIFICATION_QUEUE } from './notifications/auth-notification-job.types';

@Module({
  imports: [
    JwtModule,
    UsersPersistenceModule,
    AuthPersistenceModule,
    ThrottlingModule,
    EmailModule,
    QueueModule,
    BullModule.registerQueue({ name: AUTH_NOTIFICATION_QUEUE }),
  ],
  controllers: [AuthController],
  providers: [
    NoQueryGuard,
    AuthService,
    AuthTokenService,
    AccountSessionGuard,
    CookieOriginGuard,
    SystemRoleGuard,
    EmailVerificationStore,
    PasswordResetStore,
    AuthNotificationMailer,
    AuthNotificationProducer,
    AuthNotificationProcessor,
  ],
  exports: [AuthService, AccountSessionGuard, SystemRoleGuard],
})
export class AuthModule {}
