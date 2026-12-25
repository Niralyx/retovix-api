import { ValidationPipe, type ValidationError } from '@nestjs/common';
import { plainToInstance, Transform } from 'class-transformer';
import { validate } from 'class-validator';
import { AppError, type FieldError } from '../errors/app-error';

function flatten(errors: ValidationError[], prefix = ''): FieldError[] {
  return errors.flatMap((e) => [
    ...Object.values(e.constraints ?? {}).slice(-1).map((message) => ({ field: prefix + e.property, message })),
    ...flatten(e.children ?? [], `${prefix}${e.property}.`),
  ]);
}

const rules = { whitelist: true, forbidNonWhitelisted: true };

export const validation = () =>
  new ValidationPipe({
    ...rules,
    transform: true,
    exceptionFactory: (errors) => new AppError('VALIDATION_FAILED', { errors: flatten(errors) }),
  });

/** The same checks for data that did not come as the body of a request. */
export async function checkDto<T extends object>(type: new () => T, value: unknown): Promise<T> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new AppError('VALIDATION_FAILED');
  const dto = plainToInstance(type, value);
  const errors = await validate(dto, rules);
  if (errors.length) throw new AppError('VALIDATION_FAILED', { errors: flatten(errors) });
  return dto;
}

const onText = (change: (text: string) => unknown) =>
  Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? change(value.trim()) : value));

export const Trim = () => onText((text) => text);
export const LowerCase = () => onText((text) => text.toLowerCase());
export const UpperCase = () => onText((text) => text.toUpperCase());
/** For optional fields: a form sends "" when nothing was entered. */
export const EmptyToUndefined = () => onText((text) => text || undefined);
