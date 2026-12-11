import { Injectable } from '@nestjs/common';
import type { CallHandler, ExecutionContext, NestInterceptor } from '@nestjs/common';
import type { Observable } from 'rxjs';
import { AuthService } from 'src/modules/auth/auth.service';
import type { AuthRequest } from 'src/modules/auth/types/auth.types';
import { ApiException } from 'src/infrastructure/http/exceptions/api.exception';

@Injectable()
export class OptionalPublicUserInterceptor implements NestInterceptor {
  constructor(private readonly auth: AuthService) {}
  async intercept(context: ExecutionContext, next: CallHandler): Promise<Observable<unknown>> {
    const request = context.switchToHttp().getRequest<AuthRequest>();
    const header = request.headers.authorization;
    if (header?.startsWith('Bearer ')) {
      try {
        request.actor = await this.auth.authenticate(header.slice(7));
      } catch (error) {
        if (!(error instanceof ApiException) || error.getStatus() >= 500) throw error;
      }
    }
    return next.handle();
  }
}
