import {
  type ArgumentsHost, type CallHandler, Catch, type ExceptionFilter, type ExecutionContext, HttpException,
  Injectable, Logger, type NestInterceptor, ValidationPipe, type ValidationError,
} from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import { randomUUID } from 'node:crypto';
import { map, type Observable } from 'rxjs';
import { AppError, type FieldProblem } from './app-error';

export interface AppRequest extends Request {
  requestId: string;
  user?: { id: string; sessionId: string };
}

const requests = new Logger('Request');

export function requestContext(req: AppRequest, res: Response, next: NextFunction) {
  const started = performance.now();
  req.requestId = randomUUID();
  res.setHeader('X-Request-Id', req.requestId);
  res.setHeader('Cache-Control', 'no-store');
  // The path without its query, which could hold personal data.
  const path = req.path;
  res.on('finish', () =>
    requests.log({
      requestId: req.requestId, userId: req.user?.id, method: req.method, path,
      status: res.statusCode, ms: Math.round(performance.now() - started),
    }),
  );
  next();
}

@Injectable()
export class EnvelopeInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const { requestId } = context.switchToHttp().getRequest<AppRequest>();
    return next.handle().pipe(map((data: unknown) => ({ data: data ?? null, meta: { requestId } })));
  }
}

const CODES: Record<number, string> = {
  400: 'BAD_REQUEST', 401: 'UNAUTHENTICATED', 403: 'FORBIDDEN', 404: 'NOT_FOUND', 409: 'CONFLICT', 413: 'TOO_LARGE', 429: 'TOO_MANY_REQUESTS',
};

@Catch()
export class ErrorFilter implements ExceptionFilter {
  private readonly logger = new Logger('Error');

  catch(error: unknown, host: ArgumentsHost) {
    const http = host.switchToHttp();
    const { requestId } = http.getRequest<AppRequest>();
    const response = http.getResponse<Response>();
    const status = statusOf(error);

    let code = CODES[status] ?? 'INTERNAL_ERROR';
    let message = 'Something went wrong. Please try again.';
    let fields: FieldProblem[] | undefined;
    if (error instanceof AppError) {
      ({ code, message, fields } = error);
      if (error.retryAfterSeconds) response.setHeader('Retry-After', String(error.retryAfterSeconds));
    } else if (status === 429) message = 'Too many attempts. Wait a minute and try again.';
    else if (status === 404) message = 'Not found.';
    else if (status < 500) message = 'The request is not valid.';
    else this.logger.error({ requestId, error: error instanceof Error ? error.stack : String(error) });

    response.status(status).json({ error: { code, message, ...(fields ? { fields } : {}) }, meta: { requestId } });
  }
}

function statusOf(error: unknown) {
  if (error instanceof HttpException) return error.getStatus();
  // Body parser errors (broken JSON, too large) are not HttpExceptions.
  const status = (error as { status?: unknown } | null)?.status;
  return typeof status === 'number' && status >= 400 && status < 500 ? status : 500;
}

function flatten(errors: ValidationError[], prefix = ''): FieldProblem[] {
  return errors.flatMap((e) => [
    ...Object.values(e.constraints ?? {}).slice(0, 1).map((message) => ({ path: prefix + e.property, message })),
    ...flatten(e.children ?? [], `${prefix}${e.property}.`),
  ]);
}

export const validation = () =>
  new ValidationPipe({
    whitelist: true,
    forbidNonWhitelisted: true,
    transform: true,
    exceptionFactory: (errors) => new AppError(400, 'VALIDATION_FAILED', 'Check the marked fields.', flatten(errors)),
  });
