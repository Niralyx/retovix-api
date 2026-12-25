import { Logger } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import { newId } from '../utils/uuid';

export interface AppRequest extends Request {
  requestId: string;
  user?: { id: string; sessionId: string; tenantId: string | null };
  /** Someone of our own team, in the owner console. */
  admin?: { id: string; name: string; email: string };
}

const requests = new Logger('Request');

export function requestContext(req: AppRequest, res: Response, next: NextFunction) {
  const started = performance.now();
  req.requestId = newId();
  res.setHeader('X-Request-Id', req.requestId);
  res.setHeader('Cache-Control', 'no-store');
  // The path without its query, which could hold personal data.
  const path = req.path;
  res.on('finish', () =>
    requests.log({
      requestId: req.requestId, userId: req.user?.id, adminId: req.admin?.id, tenantId: req.user?.tenantId ?? undefined, method: req.method, path,
      status: res.statusCode, ms: Math.round(performance.now() - started),
    }),
  );
  next();
}
