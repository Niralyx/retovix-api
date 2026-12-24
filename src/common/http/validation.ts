import { ValidationPipe, type ValidationError } from '@nestjs/common';
import { Transform } from 'class-transformer';
import { AppError, type FieldError } from '../errors/app-error';

function flatten(errors: ValidationError[], prefix = ''): FieldError[] {
  return errors.flatMap((e) => [
    ...Object.values(e.constraints ?? {}).slice(-1).map((message) => ({ field: prefix + e.property, message })),
    ...flatten(e.children ?? [], `${prefix}${e.property}.`),
  ]);
}

export const validation = () =>
  new ValidationPipe({
    whitelist: true,
    forbidNonWhitelisted: true,
    transform: true,
    exceptionFactory: (errors) => new AppError('VALIDATION_FAILED', { errors: flatten(errors) }),
  });

const onText = (change: (text: string) => unknown) =>
  Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? change(value.trim()) : value));

export const Trim = () => onText((text) => text);
export const LowerCase = () => onText((text) => text.toLowerCase());
export const UpperCase = () => onText((text) => text.toUpperCase());
/** For optional fields: a form sends "" when nothing was entered. */
export const EmptyToUndefined = () => onText((text) => text || undefined);
