/** Prices per location and month, without tax, in paise. The public site shows the same ones in its plans.ts. */
export const PLAN_CODES = ['free', 'standard', 'professional', 'premium'] as const;
export const BILLING_CYCLES = ['monthly', 'yearly'] as const;
export const CURRENCY = 'INR';
export const TRIAL_DAYS = 15;

export type Plan = (typeof PLAN_CODES)[number];
export type BillingCycle = (typeof BILLING_CYCLES)[number];

export const PLANS: { code: Plan; name: string; monthlyMinor: number; yearlyMinor: number }[] = [
  { code: 'free', name: 'Free', monthlyMinor: 0, yearlyMinor: 0 },
  { code: 'standard', name: 'Standard', monthlyMinor: 79_900, yearlyMinor: 64_900 },
  { code: 'professional', name: 'Professional', monthlyMinor: 159_900, yearlyMinor: 129_900 },
  { code: 'premium', name: 'Premium', monthlyMinor: 259_900, yearlyMinor: 209_900 },
];

export function priceOf(code: Plan, billing: BillingCycle, locations: number) {
  const plan = PLANS.find((p) => p.code === code);
  if (!plan) throw new Error(`Unknown plan ${code}`);
  const perMonthMinor = billing === 'yearly' ? plan.yearlyMinor : plan.monthlyMinor;
  return { name: plan.name, perMonthMinor, perPeriodMinor: perMonthMinor * locations * (billing === 'yearly' ? 12 : 1) };
}
