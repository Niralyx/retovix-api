import type { Model } from 'mongoose';
import type { TenantDatabase } from '../../../database/tenant-databases.service';
import { Branch, type Onboarding, Settings } from '../../../database/tenant.schemas';
import type { Tenant, TenantDocument } from '../access/organization.schemas';

export interface OpenBusiness {
  tenant: TenantDocument;
  db: TenantDatabase;
}

/** In the order of the checklist. Saved by name, so that the order can change; the API counts them from 1. */
export const SETUP_STEPS = ['store', 'tax', 'items', 'stock', 'preferences', 'register', 'mobile_store', 'team'] as const;
export type SetupStep = (typeof SETUP_STEPS)[number];

/** The first version had the steps branch (3) and email sender (7), which are no longer part of the setup. */
const OLD_STEPS: Record<number, SetupStep> = { 1: 'store', 2: 'tax', 4: 'preferences', 5: 'items', 6: 'stock', 8: 'team' };

/** Which of the setup steps are done, and the next open one. */
export function progress({ steps, completedSteps: old }: Onboarding) {
  const done = new Set<string | undefined>([...steps, ...old.map((step) => OLD_STEPS[step])]);
  const completedSteps = SETUP_STEPS.flatMap((step, i) => (done.has(step) ? [i + 1] : []));
  const next = SETUP_STEPS.findIndex((step) => !done.has(step));
  return { completedSteps, currentStep: next < 0 ? SETUP_STEPS.length : next + 1, completed: next < 0 };
}

/** Saves settings and finishes a step. The shop's own database first: if the platform copy fails, saving again repairs it. */
export async function saveStep(
  tenants: Model<Tenant>, { tenant, db }: OpenBusiness, step: SetupStep, settings: Record<string, unknown> = {}, copy: Record<string, unknown> = {},
): Promise<OpenBusiness & { settings: Settings }> {
  const saved = await db.model(Settings).findByIdAndUpdate(
    tenant._id, { $set: settings, $addToSet: { 'onboarding.steps': step } }, { returnDocument: 'after' },
  ).orFail();
  const { completed, currentStep } = progress(saved.onboarding);
  const updated = await tenants.findByIdAndUpdate(
    tenant._id, { $set: { ...copy, onboardingCompleted: completed, onboardingStep: currentStep } }, { returnDocument: 'after' },
  ).orFail();
  return { tenant: updated, db, settings: saved };
}

/** Its code can change, so the oldest one is meant. */
const oldest = { createdAt: 1, _id: 1 } as const;
export const firstBranch = (db: TenantDatabase) => db.model(Branch).findOne().sort(oldest).orFail();
export const updateFirstBranch = (db: TenantDatabase, changes: Partial<Branch>) =>
  db.model(Branch).findOneAndUpdate({}, { $set: changes }, { sort: oldest }).orFail();
