import { Injectable } from '@nestjs/common';
import type { CanActivate, ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { IS_PUBLIC_KEY } from 'src/infrastructure/http/decorators/public.decorator';
import { ERROR_CODES } from 'src/infrastructure/http/constants/error-codes';
import { ApiException } from 'src/infrastructure/http/exceptions/api.exception';
import type { SystemRole } from 'src/modules/users/user.constants';
import { SYSTEM_ROLES_KEY } from '../decorators/system-roles.decorator';
import type { AuthRequest } from '../types/auth.types';

@Injectable()
export class SystemRoleGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}
  canActivate(context: ExecutionContext): boolean {
    const targets = [context.getHandler(), context.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, targets)) return true;
    const roles = this.reflector.getAllAndOverride<SystemRole[]>(SYSTEM_ROLES_KEY, targets) ?? [];
    if (!roles.length) return true;
    const actor = context.switchToHttp().getRequest<AuthRequest>().actor;
    if (!actor || !roles.includes(actor.systemRole))
      throw new ApiException(403, ERROR_CODES.FORBIDDEN, 'Access is forbidden.');
    return true;
  }
}
