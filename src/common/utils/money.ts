/** Digits after the point: 2 for INR, 0 for JPY, 3 for KWD. */
export const currencyDigits = (currency: string) => new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits ?? 2;

/** Money is stored as a whole number in the smallest unit: 125.50 INR is 12550. */
export const toMinor = (amount: number, digits: number) => Math.round(amount * 10 ** digits);
export const fromMinor = (minor: number, digits: number) => minor / 10 ** digits;
/** 1.005 has too many digits for INR. */
export const fitsCurrency = (amount: number, digits: number) => Number(amount.toFixed(digits)) === amount;
