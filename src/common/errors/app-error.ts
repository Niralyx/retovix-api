import { HttpException } from '@nestjs/common';
import { type ErrorCode, ERRORS } from './error-codes';

export interface FieldError {
  field: string;
  message: string;
}

interface Details {
  /** Shown below the form field with this name. */
  errors?: FieldError[];
  retryAfterSeconds?: number;
}

/** An expected error. Status and message come from the list of error codes. */
export class AppError extends HttpException {
  readonly errors: FieldError[];
  readonly retryAfterSeconds: number | undefined;

  constructor(readonly code: ErrorCode, details: Details = {}) {
    super(ERRORS[code].message, ERRORS[code].status);
    this.errors = details.errors ?? [];
    this.retryAfterSeconds = details.retryAfterSeconds;
  }

  /** The message of the code itself, below one field. */
  static onField(code: ErrorCode, field: string, message: string = ERRORS[code].message) {
    return new AppError(code, { errors: [{ field, message }] });
  }
}
