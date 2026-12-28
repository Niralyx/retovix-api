/** Prices per location and month, without tax, in paise. The public site shows the same ones in its plans.ts. */
export const PLAN_CODES = ['free', 'standard', 'professional', 'premium'] as const;
export const BILLING_CYCLES = ['monthly', 'yearly'] as const;
export const CURRENCY = 'INR';
export const TRIAL_DAYS = 15;

export type Plan = (typeof PLAN_CODES)[number];
export type BillingCycle = (typeof BILLING_CYCLES)[number];

/** Parts of the app that not every plan has. `roles`: more roles than manager and cashier, and access per store. `support`: our team answers these shops first. */
export const PLAN_FEATURES = ['reports', 'imports', 'roles', 'support'] as const;
export type PlanFeature = (typeof PLAN_FEATURES)[number];

export interface PlanLimits {
  /** Open stores. Null: no limit. */
  maxStores: number | null;
  /** Everyone with access, with the owner and open invitations. Null: no limit. */
  maxPeople: number | null;
  features: PlanFeature[];
}

export const PLANS: ({ code: Plan; name: string; monthlyMinor: number; yearlyMinor: number } & PlanLimits)[] = [
  { code: 'free', name: 'Free', monthlyMinor: 0, yearlyMinor: 0, maxStores: 1, maxPeople: 2, features: [] },
  { code: 'standard', name: 'Standard', monthlyMinor: 79_900, yearlyMinor: 64_900, maxStores: 1, maxPeople: 5, features: ['reports', 'imports'] },
  { code: 'professional', name: 'Professional', monthlyMinor: 159_900, yearlyMinor: 129_900, maxStores: 5, maxPeople: 25, features: ['reports', 'imports', 'roles'] },
  { code: 'premium', name: 'Premium', monthlyMinor: 259_900, yearlyMinor: 209_900, maxStores: null, maxPeople: null, features: ['reports', 'imports', 'roles', 'support'] },
];

export function planOf(code: Plan) {
  const plan = PLANS.find((p) => p.code === code);
  if (!plan) throw new Error(`Unknown plan ${code}`);
  return plan;
}

/** These wait for a paid plan once the trial has ended. Billing, stock and the data of a shop never do. */
const PAID_FEATURES: PlanFeature[] = ['reports', 'imports'];
export const featuresOf = (code: Plan, trialEnded: boolean) => planOf(code).features.filter((one) => !trialEnded || !PAID_FEATURES.includes(one));

export const fits = (count: number, most: number | null) => most === null || count <= most;

export function priceOf(code: Plan, billing: BillingCycle, locations: number) {
  const plan = planOf(code);
  const perMonthMinor = billing === 'yearly' ? plan.yearlyMinor : plan.monthlyMinor;
  return { name: plan.name, perMonthMinor, perPeriodMinor: perMonthMinor * locations * (billing === 'yearly' ? 12 : 1) };
}
