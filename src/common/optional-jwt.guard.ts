import { Injectable } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';

// Lets a route serve both anonymous and authenticated callers.
// `user` is the authenticated user, or null when there is no valid token.
@Injectable()
export class OptionalJwtGuard extends AuthGuard('jwt') {
  handleRequest<TUser = unknown>(_err: unknown, user: TUser | false): TUser | null {
    return user || null;
  }
}
