import { Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR, APP_PIPE } from '@nestjs/core';
import { AppConfigModule } from './config/config.module';
import { HealthModule } from './infrastructure/health/health.module';
import { ApiExceptionFilter } from './infrastructure/http/filters/api-exception.filter';
import { RequestBodyGuard } from './infrastructure/http/guards/request-body.guard';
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
import { ActorMutationThrottleGuard } from './infrastructure/throttling/actor-mutation-throttle.guard';
import { ThrottlingModule } from './infrastructure/throttling/throttling.module';
import { AuthModule } from './modules/auth/auth.module';
import { AccountSessionGuard } from './modules/auth/guards/account-session.guard';
import { UsersModule } from './modules/users/users.module';
import { SystemRoleGuard } from './modules/auth/guards/system-role.guard';
import { RestaurantsModule } from './modules/restaurants/restaurants.module';
import { RestaurantsAccessModule } from './modules/restaurants/access/restaurants-access.module';
import { RestaurantAccessGuard } from './modules/restaurants/access/restaurant-access.guard';
import { StaffModule } from './modules/staff/staff.module';
import { MenuModule } from './modules/menu/menu.module';
import { TablesModule } from './modules/tables/tables.module';
import { OrdersModule } from './modules/orders/orders.module';
import { PaymentsModule } from './modules/payments/payments.module';
import { PosModule } from './modules/pos/pos.module';
import { ReportsModule } from './modules/reports/reports.module';
import { AdminModule } from './modules/admin/admin.module';
import { MediaModule } from './modules/media/media.module';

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
    RestaurantsAccessModule,
    RestaurantsModule,
    StaffModule,
    MenuModule,
    TablesModule,
    OrdersModule,
    PaymentsModule,
    PosModule,
    ReportsModule,
    AdminModule,
    MediaModule,
  ],
  providers: [
    CorrelationIdMiddleware,
    ApiExceptionFilter,
    HttpLoggingInterceptor,
    RequestTimeoutInterceptor,
    ResponseEnvelopeInterceptor,
    { provide: APP_GUARD, useExisting: IpThrottleGuard },
    { provide: APP_GUARD, useExisting: AccountSessionGuard },
    { provide: APP_GUARD, useExisting: SystemRoleGuard },
    { provide: APP_GUARD, useExisting: RestaurantAccessGuard },
    { provide: APP_GUARD, useExisting: ActorMutationThrottleGuard },
    { provide: APP_GUARD, useClass: RequestBodyGuard },
    { provide: APP_PIPE, useFactory: createValidationPipe },
    { provide: APP_INTERCEPTOR, useExisting: HttpLoggingInterceptor },
    { provide: APP_INTERCEPTOR, useExisting: RequestTimeoutInterceptor },
    { provide: APP_INTERCEPTOR, useExisting: ResponseEnvelopeInterceptor },
    { provide: APP_FILTER, useExisting: ApiExceptionFilter },
  ],
})
export class AppModule {}
