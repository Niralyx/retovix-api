/** The part of an uploaded file that is used. Its name and type come from the browser and prove nothing. */
export interface UploadedPicture {
  buffer: Buffer;
}

/** Read from the content. No SVG: it can carry scripts. */
export function pictureType(content: Buffer) {
  if (content.subarray(0, 8).toString('hex') === '89504e470d0a1a0a') return 'image/png';
  if (content.subarray(0, 3).toString('hex') === 'ffd8ff') return 'image/jpeg';
  if (content.toString('latin1', 0, 4) === 'RIFF' && content.toString('latin1', 8, 12) === 'WEBP') return 'image/webp';
  return null;
}

export const dataUrl = (content: Buffer) => `data:${pictureType(content)};base64,${content.toString('base64')}`;
