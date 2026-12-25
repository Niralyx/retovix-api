import { AppError } from '../errors/app-error';

/** The Idempotency-Key header: sending the same request again must not save it twice. */
export function checkRequestKey(key: string | undefined) {
  if (!key || key.length < 8 || key.length > 100) throw new AppError('IDEMPOTENCY_KEY_REQUIRED');
  return key;
}
