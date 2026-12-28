/** Every error the API can answer with. The code is stable; the frontend may depend on it. */
export const ERRORS = {
  // General
  BAD_REQUEST: { status: 400, message: 'The request is not valid.' },
  VALIDATION_FAILED: { status: 400, message: 'Check the marked fields.' },
  UNAUTHENTICATED: { status: 401, message: 'Your session has ended. Sign in again.' },
  FORBIDDEN: { status: 403, message: 'You do not have permission to do this.' },
  WRONG_ORIGIN: { status: 403, message: 'This request is not allowed from here.' },
  NOT_FOUND: { status: 404, message: 'Not found.' },
  CONFLICT: { status: 409, message: 'This was changed by someone else. Reload and try again.' },
  TOO_LARGE: { status: 413, message: 'The request is too large.' },
  TOO_MANY_REQUESTS: { status: 429, message: 'Too many attempts. Wait a minute and try again.' },
  INTERNAL_ERROR: { status: 500, message: 'Something went wrong. Please try again.' },
  NOT_READY: { status: 503, message: 'Not ready.' },
  // Accounts
  EMAIL_EXISTS: {
    status: 409,
    message: 'An account already exists for this email address. Sign in or use a different email address to sign up.',
  },
  WEAK_PASSWORD: { status: 400, message: 'Your password is not secure. Please use a different password.' },
  CODE_INVALID: { status: 400, message: 'This code is not correct. Check it and try again.' },
  CODE_EXPIRED: { status: 400, message: 'This code has expired. Ask for a new one.' },
  CODE_LOCKED: { status: 400, message: 'Too many wrong codes. Ask for a new one.' },
  VERIFICATION_ENDED: { status: 400, message: 'This sign-up has expired. Please sign up again.' },
  RESEND_TOO_SOON: { status: 429, message: 'Wait a moment before asking for another code.' },
  TOO_MANY_CODES: { status: 429, message: 'Too many codes were sent to this address. Try again in an hour.' },
  WRONG_LOGIN: { status: 401, message: 'Email or password is incorrect.' },
  ACCOUNT_LOCKED: { status: 429, message: 'Too many failed attempts. Try again in a few minutes or set a new password.' },
  LINK_INVALID: { status: 400, message: 'This link is old or already used. Ask for a new one.' },
  WRONG_PASSWORD: { status: 400, message: 'Your current password is not correct.' },
  SIGN_IN_LOCKED: { status: 429, message: 'Too many failed attempts. Wait 15 minutes and try again.' },
  SIGN_IN_EXPIRED: { status: 400, message: 'This sign-in took too long or had too many wrong codes. Start again.' },
  // Businesses
  IDEMPOTENCY_KEY_REQUIRED: { status: 400, message: 'Send an Idempotency-Key header of 8 to 100 characters.' },
  NO_BUSINESS_OPEN: { status: 409, message: 'Open a business first.' },
  ORGANIZATION_LIMIT: { status: 409, message: 'You have reached the number of businesses one account can create.' },
  ORGANIZATION_NOT_READY: { status: 409, message: 'This business is still being set up. Try again in a moment.' },
  ORGANIZATION_SUSPENDED: { status: 403, message: 'This business is suspended. Contact support.' },
  // Staff
  INVITATION_JUST_SENT: { status: 429, message: 'This invitation was sent a moment ago. Wait a minute before sending it again.' },
  TOO_MANY_INVITATIONS: { status: 409, message: 'Too many invitations are waiting. Withdraw some of them first.' },
  // Taxes
  DEFAULT_TAX_IN_USE: { status: 409, message: 'This is the default tax. Choose another default tax first.' },
  // Items
  NAME_IN_USE: { status: 409, message: 'Items use this. Change those items first.' },
  ITEM_HAS_STOCK: { status: 409, message: 'This item has a stock history, so it cannot be deleted. Mark it as inactive instead.' },
  // Stock
  STOCK_ALREADY_USED: { status: 409, message: 'Some of this stock is already gone, so it cannot be undone. Make a new adjustment instead.' },
  // Stores
  LAST_STORE: { status: 409, message: 'This is your only open store, so it cannot be closed.' },
  STORE_CLOSED: { status: 409, message: 'This store is closed. Open it again under Settings, Stores.' },
  STORE_REGISTER_OPEN: { status: 409, message: 'A register of this store is still open. Close it first.' },
  STORE_HAS_HELD_BILLS: { status: 409, message: 'This store has bills on hold. Finish or delete them first.' },
  // Accounts
  ACCOUNTS_ALL_STORES: { status: 403, message: 'Accounts show the money of all stores, and you can use only some of them. Ask the owner.' },
  ACCOUNTS_STARTED: { status: 409, message: 'Your accounts are already set up.' },
  ACCOUNTS_NOT_STARTED: { status: 409, message: 'Set up your accounts first.' },
  ACCOUNT_IN_USE: { status: 409, message: 'This account was used already, so it cannot be deleted. Stop using it instead.' },
  ACCOUNT_GETS_SALES: { status: 409, message: 'Money of bills goes to this account. Choose another one for it first.' },
  MONEY_CATEGORY_IN_USE: { status: 409, message: 'This category is in use, so it cannot be deleted. Make it inactive instead.' },
  MONEY_CATEGORY_FIXED: { status: 409, message: 'This category belongs to Retovix and cannot be changed or deleted.' },
  MONEY_RECORD_FIXED: { status: 409, message: 'This was approved already, so it cannot be changed or deleted. Reverse it instead.' },
  MONEY_RECORD_PENDING: { status: 409, message: 'This is not approved yet. Delete it instead.' },
  // Registers
  REGISTER_IN_USE: { status: 409, message: 'This register was used already, so it cannot be deleted. Make it inactive instead.' },
  REGISTER_INACTIVE: { status: 409, message: 'This register is inactive. Make it active first.' },
  REGISTER_ALREADY_OPEN: { status: 409, message: 'This register is already open.' },
  REGISTER_NOT_OPEN: { status: 409, message: 'This register is already closed.' },
  // Billing
  ITEM_CODE_UNKNOWN: { status: 404, message: 'No item for sale has this barcode or SKU.' },
  SALE_TOTAL_CHANGED: { status: 409, message: 'A price or tax was changed in the meantime. Check the new total.' },
  SALE_ALREADY_SAVED: { status: 409, message: 'This bill was already saved, before it was changed. Find it under Invoices and start a new bill.' },
  RETURN_TOTAL_CHANGED: { status: 409, message: 'Something else of this bill was returned in the meantime. Check the new refund.' },
  RETURN_ALREADY_SAVED: { status: 409, message: 'This return was already saved, before it was changed. Find it under Returns.' },
  SALE_CANCELLED: { status: 409, message: 'This bill was cancelled, so nothing of it can come back.' },
  SALE_HAS_RETURNS: { status: 409, message: 'Some of this bill was returned already. Return the rest instead.' },
  SALE_CANCEL_TOO_LATE: { status: 409, message: 'A bill can be cancelled only on its day, while its register is open. Take the goods back as a return instead.' },
  REGISTER_CASH_SHORT: { status: 409, message: 'There is not enough cash in the register to give the money back.' },
  HELD_BILL_TAKEN: { status: 409, message: 'Another cashier has taken this bill already.' },
  HELD_BILLS_FULL: { status: 409, message: 'This store has 100 bills on hold. Finish or delete some first.' },
  // Imports
  IMPORT_UNDO_NOT_POSSIBLE: { status: 409, message: 'This import cannot be undone. That is possible for 7 days, once it has ended.' },
  // Plan and billing
  PLAN_IS_PAID: { status: 409, message: 'This plan is paid. Contact us to change it.' },
  PLAN_PRICE_CHANGED: { status: 409, message: 'The price of your plan was changed in the meantime. Check the new price.' },
  PLAN_FEATURE_MISSING: { status: 403, message: 'Your plan does not have this. The owner can change the plan under Settings.' },
  PLAN_STORES_FULL: { status: 409, message: 'Your plan has no room for another open store. Change to a larger plan first.' },
  PLAN_PEOPLE_FULL: { status: 409, message: 'All places for people in this plan are taken. Remove a person or an invitation, or change to a larger plan.' },
  PLAN_TOO_SMALL: { status: 409, message: 'This plan is too small for your open stores and people. Close stores, or remove people and invitations, first.' },
  PAYMENT_REQUIRED: { status: 402, message: 'The free trial has ended. Contact us to continue with a paid plan.' },
} as const;

export type ErrorCode = keyof typeof ERRORS;
