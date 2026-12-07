import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import { createClerkClient } from '@clerk/backend';
import type { Request } from 'express';

import { IS_PUBLIC_KEY } from '../decorators/public.decorator';

export interface AuthenticatedRequest extends Request {
  authUser?: {
    userId: string;
    sessionId: string;
  };
}

@Injectable()
export class ClerkAuthGuard implements CanActivate {
  private readonly clerkClient: ReturnType<typeof createClerkClient>;
  private readonly frontendUrl: string;

  constructor(
    config: ConfigService,
    private readonly reflector: Reflector,
  ) {
    this.clerkClient = createClerkClient({
      publishableKey: config.getOrThrow<string>('CLERK_PUBLISHABLE_KEY'),
      secretKey: config.getOrThrow<string>('CLERK_SECRET_KEY'),
    });

    this.frontendUrl = config.getOrThrow<string>('FRONTEND_URL');
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);

    if (isPublic) {
      return true;
    }

    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();

    const authorization = request.headers.authorization;

    if (!authorization?.startsWith('Bearer ')) {
      throw new UnauthorizedException('Authentication required');
    }

    const headers = new Headers({
      authorization,
    });

    if (request.headers.origin) {
      headers.set('origin', request.headers.origin);
    }

    const clerkRequest = new globalThis.Request(
      new URL(request.originalUrl, 'http://localhost:4001'),
      {
        method: request.method,
        headers,
      },
    );

    try {
      const requestState = await this.clerkClient.authenticateRequest(clerkRequest, {
        authorizedParties: [this.frontendUrl],
        acceptsToken: 'session_token',
      });

      if (!requestState.isAuthenticated) {
        throw new UnauthorizedException();
      }

      const auth = requestState.toAuth();

      if (!auth.userId || !auth.sessionId) {
        throw new UnauthorizedException();
      }

      request.authUser = {
        userId: auth.userId,
        sessionId: auth.sessionId,
      };

      return true;
    } catch {
      throw new UnauthorizedException('Invalid or expired session');
    }
  }
}
