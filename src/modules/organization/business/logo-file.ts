import { AppError } from '../../../common/errors/app-error';

export const LOGO_MAX_BYTES = 1024 * 1024;

/** The part of an uploaded file that is used. Its name and type come from the browser and prove nothing. */
export interface UploadedLogo {
  buffer: Buffer;
}

/** No SVG: it can carry scripts. */
function pictureType(content: Buffer) {
  if (content.subarray(0, 8).toString('hex') === '89504e470d0a1a0a') return 'image/png';
  if (content.subarray(0, 3).toString('hex') === 'ffd8ff') return 'image/jpeg';
  if (content.toString('latin1', 0, 4) === 'RIFF' && content.toString('latin1', 8, 12) === 'WEBP') return 'image/webp';
  return null;
}

export function readLogo(file: UploadedLogo | undefined) {
  const mimeType = file && pictureType(file.buffer);
  if (!mimeType) throw AppError.onField('VALIDATION_FAILED', 'logo', 'Choose a PNG, JPEG or WebP picture');
  return { mimeType, content: file.buffer };
}
