import { AppError } from '../../../common/errors/app-error';
import { pictureType, type UploadedPicture } from '../../../common/utils/picture';

export const LOGO_MAX_BYTES = 1024 * 1024;

export function readLogo(file: UploadedPicture | undefined) {
  const mimeType = file && pictureType(file.buffer);
  if (!mimeType) throw AppError.onField('VALIDATION_FAILED', 'logo', 'Choose a PNG, JPEG or WebP picture');
  return { mimeType, content: file.buffer };
}
