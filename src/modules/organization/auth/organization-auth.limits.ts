export const MINUTE = 60_000;

export const LIMITS = {
  codeLife: 10 * MINUTE, codeAttempts: 5, codesPerRegistration: 5, resendWait: MINUTE,
  registrationLife: 60 * MINUTE, registrationsPerHour: 5,
  resetLife: 30 * MINUTE, resetsPerHour: 3,
  failedLogins: 10, loginWindow: 15 * MINUTE,
};

export const later = (ms: number) => new Date(Date.now() + ms);
export const ago = (ms: number) => new Date(Date.now() - ms);
export const secondsUntil = (time: number) => Math.max(1, Math.ceil((time - Date.now()) / 1000));
