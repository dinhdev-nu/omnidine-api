import { SetMetadata } from '@nestjs/common';
import type { SystemRole } from 'src/modules/users/user.constants';

export const SYSTEM_ROLES_KEY = 'system-roles';
export const SystemRoles = (...roles: SystemRole[]): MethodDecorator & ClassDecorator =>
  SetMetadata(SYSTEM_ROLES_KEY, roles);
