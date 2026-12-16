import { createParamDecorator, ExecutionContext } from '@nestjs/common';
import { SystemRole } from '../../../generated/prisma/client';

export interface AuthUser {
  id: string;
  systemRole: SystemRole;
}

export const CurrentUser = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): AuthUser =>
    ctx.switchToHttp().getRequest().user,
);
