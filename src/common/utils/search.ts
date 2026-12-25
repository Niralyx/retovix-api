/** Finds the text anywhere, in any case. */
export const containing = (text: string) => new RegExp(text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');

/** "98401 12233" finds +919840112233. Null: this is no part of a phone number. */
export function phonePart(text: string) {
  const digits = /^[\d\s()+.-]+$/.test(text) ? text.replace(/\D/g, '') : '';
  return digits.length >= 4 ? new RegExp(digits) : null;
}
