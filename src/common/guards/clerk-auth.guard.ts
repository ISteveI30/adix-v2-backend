
import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';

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
  private readonly backendUrl: string;
  private readonly allowedUserId: string;

  constructor(
    config: ConfigService,
    private readonly reflector: Reflector,
  ) {
    this.clerkClient = createClerkClient({
      publishableKey: config.getOrThrow<string>(
        'CLERK_PUBLISHABLE_KEY',
      ),
      secretKey: config.getOrThrow<string>(
        'CLERK_SECRET_KEY',
      ),
    });

    this.frontendUrl = new URL(
      config.getOrThrow<string>('FRONTEND_URL'),
    ).origin;

    this.backendUrl = config.getOrThrow<string>(
      'BACKEND_URL',
    );

    this.allowedUserId = config.getOrThrow<string>(
      'CLERK_ALLOWED_USER_ID',
    );
  }

  async canActivate(
    context: ExecutionContext,
  ): Promise<boolean> {
    const isPublic =
      this.reflector.getAllAndOverride<boolean>(
        IS_PUBLIC_KEY,
        [
          context.getHandler(),
          context.getClass(),
        ],
      );

    if (isPublic) {
      return true;
    }

    const request = context
      .switchToHttp()
      .getRequest<AuthenticatedRequest>();

    const authorization = request.headers.authorization;

    if (!authorization?.startsWith('Bearer ')) {
      throw new UnauthorizedException(
        'Authentication required',
      );
    }

    const headers = new Headers({
      authorization,
    });

    if (request.headers.origin) {
      headers.set('origin', request.headers.origin);
    }

    const requestUrl = new URL(this.backendUrl);

    requestUrl.pathname = request.path;

    const clerkRequest = new globalThis.Request(
      requestUrl,
      {
        method: request.method,
        headers,
      },
    );

    const requestState = await this.clerkClient
      .authenticateRequest(clerkRequest, {
        authorizedParties: [this.frontendUrl],
        acceptsToken: 'session_token',
      })
      .catch(() => {
        throw new UnauthorizedException(
          'Invalid or expired session',
        );
      });

    if (!requestState.isAuthenticated) {
      throw new UnauthorizedException(
        'Invalid or expired session',
      );
    }

    const auth = requestState.toAuth();

    if (!auth.userId || !auth.sessionId) {
      throw new UnauthorizedException(
        'Invalid or expired session',
      );
    }

    if (auth.userId !== this.allowedUserId) {
      throw new ForbiddenException(
        'User is not authorized to access ADIX',
      );
    }

    request.authUser = {
      userId: auth.userId,
      sessionId: auth.sessionId,
    };

    return true;
  }
}
