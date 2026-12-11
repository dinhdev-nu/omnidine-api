import { Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR, APP_PIPE } from '@nestjs/core';
import { AppConfigModule } from './config/config.module';
import { HealthModule } from './infrastructure/health/health.module';
import { ApiExceptionFilter } from './infrastructure/http/filters/api-exception.filter';
import { HttpLoggingInterceptor } from './infrastructure/http/interceptors/http-logging.interceptor';
import { RequestTimeoutInterceptor } from './infrastructure/http/interceptors/request-timeout.interceptor';
import { ResponseEnvelopeInterceptor } from './infrastructure/http/interceptors/response-envelope.interceptor';
import { CorrelationIdMiddleware } from './infrastructure/http/middleware/correlation-id.middleware';
import { createValidationPipe } from './infrastructure/http/pipes/strict-validation.pipe';
import { LoggingModule } from './infrastructure/logging/logging.module';
import { MongoModule } from './infrastructure/mongo/mongo.module';
import { QueueModule } from './infrastructure/queue/queue.module';
import { RedisModule } from './infrastructure/redis/redis.module';
import { IpThrottleGuard } from './infrastructure/throttling/ip-throttle.guard';
import { ThrottlingModule } from './infrastructure/throttling/throttling.module';
import { AuthModule } from './modules/auth/auth.module';
import { OrderModule } from './modules/order/order.module';
import { PaymentModule } from './modules/payment/payment.module';
import { RestaurantModule } from './modules/restaurant/restaurant.module';
import { UploadModule } from './modules/upload/upload.module';
import { AccountSessionGuard } from './modules/auth/guards/account-session.guard';
import { UsersModule } from './modules/users/users.module';
import { PermissionGuard } from './common/guards/permission.guard';
import { RestaurantAuthGuard } from './common/guards/restaurant-auth.guard';
import { SystemRoleGuard } from './modules/auth/guards/system-role.guard';

@Module({
  imports: [
    AppConfigModule,
    // Keep logging before I/O globals so its shutdown completion hook runs after theirs.
    LoggingModule,
    MongoModule,
    RedisModule,
    QueueModule,
    ThrottlingModule,
    HealthModule,
    AuthModule,
    UsersModule,
    RestaurantModule,
    OrderModule,
    PaymentModule,
    UploadModule,
  ],
  providers: [
    CorrelationIdMiddleware,
    ApiExceptionFilter,
    HttpLoggingInterceptor,
    RequestTimeoutInterceptor,
    ResponseEnvelopeInterceptor,
    RestaurantAuthGuard,
    PermissionGuard,
    { provide: APP_GUARD, useExisting: IpThrottleGuard },
    { provide: APP_GUARD, useExisting: AccountSessionGuard },
    { provide: APP_GUARD, useExisting: SystemRoleGuard },
    { provide: APP_GUARD, useExisting: RestaurantAuthGuard },
    { provide: APP_GUARD, useExisting: PermissionGuard },
    { provide: APP_PIPE, useFactory: createValidationPipe },
    { provide: APP_INTERCEPTOR, useExisting: HttpLoggingInterceptor },
    { provide: APP_INTERCEPTOR, useExisting: RequestTimeoutInterceptor },
    { provide: APP_INTERCEPTOR, useExisting: ResponseEnvelopeInterceptor },
    { provide: APP_FILTER, useExisting: ApiExceptionFilter },
  ],
})
export class AppModule {}
