import { createParamDecorator } from '@nestjs/common';
import type { ExecutionContext } from '@nestjs/common';
import type { AuthActor, AuthRequest } from '../types/auth.types';

export const CurrentActor = createParamDecorator(
  (
    field: keyof AuthActor | undefined,
    context: ExecutionContext,
  ): AuthActor | string | undefined => {
    const actor = context.switchToHttp().getRequest<AuthRequest>().actor;
    return field ? actor?.[field] : actor;
  },
);
