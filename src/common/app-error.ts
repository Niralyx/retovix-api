import { HttpException } from '@nestjs/common';

export interface FieldProblem {
  path: string;
  message: string;
}

/** An expected error with a stable code for the frontend. */
export class AppError extends HttpException {
  constructor(
    status: number,
    readonly code: string,
    message: string,
    readonly fields?: FieldProblem[],
    readonly retryAfterSeconds?: number,
  ) {
    super(message, status);
  }
}
