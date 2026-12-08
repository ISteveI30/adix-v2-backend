
import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';

import type { Request, Response } from 'express';

import { Prisma } from '../../generated/prisma/client';

interface ErrorDetail {
  statusCode: number;
  code: string;
  message: string | string[];
}

@Catch()
export class GlobalExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(
    GlobalExceptionFilter.name,
  );

  catch(exception: unknown, host: ArgumentsHost): void {
    const context = host.switchToHttp();
    const response = context.getResponse<Response>();
    const request = context.getRequest<Request>();

    const error = this.resolveException(exception);

    if (error.statusCode >= 500) {
      const errorType =
        exception instanceof Error
          ? exception.name
          : 'UnknownError';

      this.logger.error(
        `${request.method} ${request.path} - ${error.code} - ${errorType}`,
      );
    }

    response.status(error.statusCode).json({
      success: false,
      statusCode: error.statusCode,
      code: error.code,
      message: error.message,
      path: request.path,
      timestamp: new Date().toISOString(),
    });
  }

  private resolveException(
    exception: unknown,
  ): ErrorDetail {
    if (exception instanceof HttpException) {
      return this.handleHttpException(exception);
    }

    if (
      exception instanceof Prisma.PrismaClientKnownRequestError
    ) {
      return this.handlePrismaException(exception);
    }

    if (
      exception instanceof Prisma.PrismaClientInitializationError
    ) {
      return {
        statusCode: HttpStatus.SERVICE_UNAVAILABLE,
        code: 'DATABASE_UNAVAILABLE',
        message: 'Base de datos temporalmente no disponible.',
      };
    }

    return {
      statusCode: HttpStatus.INTERNAL_SERVER_ERROR,
      code: 'INTERNAL_SERVER_ERROR',
      message: 'Ocurrió un error interno en el servidor.',
    };
  }

  private handleHttpException(
    exception: HttpException,
  ): ErrorDetail {
    const statusCode = exception.getStatus();
    const response = exception.getResponse();

    const codes: Record<number, string> = {
      400: 'VALIDATION_ERROR',
      401: 'UNAUTHORIZED',
      403: 'FORBIDDEN',
      404: 'NOT_FOUND',
      405: 'METHOD_NOT_ALLOWED',
      409: 'CONFLICT',
      422: 'UNPROCESSABLE_ENTITY',
      429: 'TOO_MANY_REQUESTS',
      500: 'INTERNAL_SERVER_ERROR',
      503: 'SERVICE_UNAVAILABLE',
    };

    let message: string | string[] = exception.message;

    if (typeof response === 'string') {
      message = response;
    } else if (
      typeof response === 'object' &&
      response !== null &&
      'message' in response
    ) {
      const value = response.message;

      if (typeof value === 'string') {
        message = value;
      } else if (Array.isArray(value)) {
        message = value.filter(
          (item): item is string =>
            typeof item === 'string',
        );
      }
    }

    if (statusCode >= 500) {
      message = 'Ocurrió un error en el servidor.';
    }

    return {
      statusCode,
      code: codes[statusCode] ?? 'HTTP_ERROR',
      message,
    };
  }

  private handlePrismaException(
    exception: Prisma.PrismaClientKnownRequestError,
  ): ErrorDetail {
    switch (exception.code) {
      case 'P2002':
        return {
          statusCode: HttpStatus.CONFLICT,
          code: 'DUPLICATE_RECORD',
          message: 'Ya existe un registro con estos datos.',
        };

      case 'P2003':
      case 'P2014':
        return {
          statusCode: HttpStatus.CONFLICT,
          code: 'RELATION_CONFLICT',
          message:
            'La operación presenta un conflicto con registros relacionados.',
        };

      case 'P2004':
        return {
          statusCode: HttpStatus.CONFLICT,
          code: 'CONSTRAINT_VIOLATION',
          message:
            'La operación incumple una restricción de integridad.',
        };

      case 'P2025':
        return {
          statusCode: HttpStatus.NOT_FOUND,
          code: 'NOT_FOUND',
          message: 'El registro solicitado no existe.',
        };

      case 'P2000':
        return {
          statusCode: HttpStatus.BAD_REQUEST,
          code: 'INVALID_DATA_LENGTH',
          message:
            'Uno de los valores supera la longitud permitida.',
        };

      case 'P2034':
        return {
          statusCode: HttpStatus.CONFLICT,
          code: 'TRANSACTION_CONFLICT',
          message:
            'Existe un conflicto de operaciones. Inténtalo nuevamente.',
        };

      case 'P1001':
      case 'P1002':
      case 'P1017':
      case 'P2024':
      case 'P2037':
        return {
          statusCode: HttpStatus.SERVICE_UNAVAILABLE,
          code: 'DATABASE_UNAVAILABLE',
          message:
            'Base de datos temporalmente no disponible.',
        };

      default:
        return {
          statusCode: HttpStatus.INTERNAL_SERVER_ERROR,
          code: 'DATABASE_ERROR',
          message:
            'Ocurrió un error al procesar la operación.',
        };
    }
  }
}
