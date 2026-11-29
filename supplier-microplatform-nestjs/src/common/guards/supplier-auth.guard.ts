import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { fromNodeHeaders } from 'better-auth/node';
import type { Request } from 'express';
import type { AuthUser } from '../types/auth-user.js';
import { SessionResolverService } from './session-resolver.service.js';

@Injectable()
export class SupplierAuthGuard implements CanActivate {
  constructor(private readonly sessions: SessionResolverService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<Request>();
    const authUser = await this.sessions.resolve(
      'SUPPLIER',
      fromNodeHeaders(request.headers),
    );
    (request as Request & { authUser: AuthUser }).authUser = authUser;
    return true;
  }
}
