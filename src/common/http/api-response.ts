import { ApiProperty } from '@nestjs/swagger';
import type { FieldError } from '../errors/app-error';

/** The one shape of every answer. Built here only, so success and error stay alike. */
export class ResponseMeta {
  @ApiProperty({ format: 'uuid', description: 'Same as the X-Request-Id header. Give it to support.' })
  requestId: string;

  @ApiProperty({ format: 'date-time' })
  timestamp: string;
}

export class SuccessResponse {
  @ApiProperty({ enum: [true] }) success: true;
  @ApiProperty({ example: 'Done.' }) message: string;
  // `data` differs per endpoint and is added in endpoint.ts.
  @ApiProperty({ type: ResponseMeta }) meta: ResponseMeta;
}

export class FieldErrorItem implements FieldError {
  @ApiProperty({ example: 'email', description: 'Name of the field in the request' }) field: string;
  @ApiProperty({ example: 'Enter a valid email address' }) message: string;
}

export class ErrorResponse {
  @ApiProperty({ enum: [false] }) success: false;
  @ApiProperty({ description: 'Text for the person' }) message: string;
  @ApiProperty({ example: 'VALIDATION_FAILED', description: 'Stable code for the program' }) code: string;
  @ApiProperty({ type: [FieldErrorItem], description: 'Empty when no field is the cause' }) errors: FieldErrorItem[];
  @ApiProperty({ type: ResponseMeta }) meta: ResponseMeta;
}

const meta = (requestId: string): ResponseMeta => ({ requestId, timestamp: new Date().toISOString() });

export const successBody = (data: unknown, message: string, requestId: string) => ({
  success: true as const, message, data: data ?? null, meta: meta(requestId),
});

export const errorBody = (code: string, message: string, errors: FieldError[], requestId: string): ErrorResponse => ({
  success: false, message, code, errors, meta: meta(requestId),
});
