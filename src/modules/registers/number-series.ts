import type { TenantDatabase } from '../../database/tenant-databases.service';
import { Branch, Settings } from '../../database/tenant.schemas';
import { Register } from './registers.schemas';

/**
 * Registers with the same code share the numbers of their bills. With two GSTINs each would get gaps, which GST does
 * not allow. Answers with a code that a store with another GSTIN has too.
 */
export async function otherSeries(db: TenantDatabase, branchId: string, taxNumber: string, codes: string[]) {
  const same = await db.model(Register).find({ branchId: { $ne: branchId }, code: { $in: codes } }).lean();
  if (!same.length) return undefined;
  const [branches, settings] = await Promise.all([db.model(Branch).find().lean(), db.model(Settings).findOne().orFail().lean()]);
  return same.find((register) => (branches.find(({ _id }) => _id === register.branchId)?.taxNumber || settings.taxNumber) !== taxNumber)?.code;
}
