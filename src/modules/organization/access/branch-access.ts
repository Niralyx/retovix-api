import { AppError } from '../../../common/errors/app-error';

/** The stores a person may use. Null: all of them. */
export interface BranchLimit {
  branchIds?: string[] | null;
}

/** Part of a filter for records with a `branchId`. */
export const inBranches = ({ branchIds }: BranchLimit) => (branchIds ? { branchId: { $in: branchIds } } : {});

export const mayUseBranch = ({ branchIds }: BranchLimit, id: string) => !branchIds || branchIds.includes(id);

export function requireBranch(limit: BranchLimit, id: string) {
  if (!mayUseBranch(limit, id)) throw AppError.onField('VALIDATION_FAILED', 'branchId', 'Select a store');
}
