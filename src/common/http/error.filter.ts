import { type ArgumentsHost, Catch, type ExceptionFilter, HttpException, Logger } from '@nestjs/common';
import type { Response } from 'express';
import { AlertsService } from '../../modules/alerts/alerts.service';
import { AppError } from '../errors/app-error';
import { type ErrorCode, ERRORS } from '../errors/error-codes';
import { errorBody } from './api-response';
import type { AppRequest } from './request-context';

/** For errors of the framework, which carry only a status. */
const BY_STATUS: Record<number, ErrorCode> = {
  401: 'UNAUTHENTICATED', 403: 'FORBIDDEN', 404: 'NOT_FOUND', 409: 'CONFLICT', 413: 'TOO_LARGE', 429: 'TOO_MANY_REQUESTS',
};

@Catch()
export class ErrorFilter implements ExceptionFilter {
  private readonly logger = new Logger('Error');

  constructor(private readonly alerts: AlertsService) {}

  catch(error: unknown, host: ArgumentsHost) {
    const http = host.switchToHttp();
    const request = http.getRequest<AppRequest>();
    const { requestId } = request;
    const response = http.getResponse<Response>();

    if (error instanceof AppError) {
      if (error.retryAfterSeconds) response.setHeader('Retry-After', String(error.retryAfterSeconds));
      response.status(error.getStatus()).json(errorBody(error.code, error.message, error.errors, requestId));
      return;
    }
    const status = statusOf(error);
    const code = BY_STATUS[status] ?? (status < 500 ? 'BAD_REQUEST' : 'INTERNAL_ERROR');
    if (status >= 500) {
      this.logger.error({ requestId, error: error instanceof Error ? error.stack : String(error) });
      const { path } = (request.route ?? {}) as { path?: string };
      void this.alerts.serverFault({ route: `${request.method} ${path ?? '(no route)'}`, requestId, error });
    }
    response.status(status).json(errorBody(code, ERRORS[code].message, [], requestId));
  }
}

function statusOf(error: unknown) {
  if (error instanceof HttpException) return error.getStatus();
  // Body parser errors (broken JSON, too large) are not HttpExceptions.
  const status = (error as { status?: unknown } | null)?.status;
  return typeof status === 'number' && status >= 400 && status < 500 ? status : 500;
}
