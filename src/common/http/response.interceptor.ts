import { type CallHandler, type ExecutionContext, Injectable, type NestInterceptor } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { map, type Observable } from 'rxjs';
import { successBody } from './api-response';
import { MESSAGE } from './endpoint';
import type { AppRequest } from './request-context';

@Injectable()
export class ResponseInterceptor implements NestInterceptor {
  constructor(private readonly reflector: Reflector) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const { requestId } = context.switchToHttp().getRequest<AppRequest>();
    const message = this.reflector.get<string | undefined>(MESSAGE, context.getHandler()) ?? 'Done.';
    return next.handle().pipe(map((data: unknown) => successBody(data, message, requestId)));
  }
}
