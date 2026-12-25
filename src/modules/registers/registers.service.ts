import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { Model } from 'mongoose';
import { AppError, type FieldError } from '../../common/errors/app-error';
import { newId } from '../../common/utils/uuid';
import { Branch, Settings } from '../../database/tenant.schemas';
import { inBranches, mayUseBranch } from '../organization/access/branch-access';
import type { CurrentBusinessInfo } from '../organization/access/business.guard';
import { Tenant } from '../organization/access/organization.schemas';
import { saveStep } from '../organization/onboarding/setup-progress';
import type { RegisterDto, RegistersView } from './registers.dto';
import { otherSeries } from './number-series';
import { Register, RegisterSession } from './registers.schemas';

/** The billing counters of a shop. Every change answers with the whole list: a shop has only a few. */
@Injectable()
export class RegistersService {
  constructor(@InjectModel(Tenant.name) private readonly tenants: Model<Tenant>) {}

  async list(business: CurrentBusinessInfo): Promise<RegistersView> {
    const { db } = business;
    const [registers, branches, open] = await Promise.all([
      db.model(Register).find(inBranches(business)).sort({ createdAt: 1, _id: 1 }).lean(), db.model(Branch).find().sort({ createdAt: 1, _id: 1 }).lean(), db.model(RegisterSession).find({ status: 'open' }).lean(),
    ]);
    return {
      registers: registers.map(({ _id, name, code, branchId, active, lastOpenedAt }) => {
        const session = open.find(({ registerId }) => registerId === _id);
        const store = branches.find((branch) => branch._id === branchId);
        return {
          id: _id, name, code, branchId, branch: store?.name ?? '', storeClosed: store?.active === false, active, used: Boolean(lastOpenedAt),
          session: session ? { id: session._id, openedAt: session.openedAt.toISOString(), openedBy: session.openedByName } : null,
        };
      }),
      branches: branches.filter(({ _id, active }) => active && mayUseBranch(business, _id)).map(({ _id, name }) => ({ id: _id, name })),
    };
  }

  async create(business: CurrentBusinessInfo, input: RegisterDto) {
    await this.save(business, newId(), input, null);
    await saveStep(this.tenants, business, 'register');
    return this.list(business);
  }

  async update(business: CurrentBusinessInfo, id: string, input: RegisterDto) {
    const old = await business.db.model(Register).findOne({ _id: id, ...inBranches(business) }).lean();
    if (!old) throw new AppError('NOT_FOUND');
    await this.save(business, id, input, old);
    return this.list(business);
  }

  async remove(business: CurrentBusinessInfo, id: string) {
    const { deletedCount } = await business.db.model(Register).deleteOne({ _id: id, ...inBranches(business), lastOpenedAt: { $exists: false } });
    if (!deletedCount) throw new AppError((await business.db.model(Register).exists({ _id: id, ...inBranches(business) })) ? 'REGISTER_IN_USE' : 'NOT_FOUND');
    return this.list(business);
  }

  private async save(business: CurrentBusinessInfo, id: string, { name, code, branchId, active }: RegisterDto, old: Register | null) {
    const { db } = business;
    const [branch, others] = await Promise.all([db.model(Branch).findOne({ _id: branchId, active: { $ne: false } }).lean(), db.model(Register).find({ branchId, _id: { $ne: id } }).lean()]);
    const errors: FieldError[] = [];
    if ((!branch && branchId !== old?.branchId) || !mayUseBranch(business, branchId)) errors.push({ field: 'branchId', message: 'Select a store' });
    if (old?.lastOpenedAt && branchId !== old.branchId) errors.push({ field: 'branchId', message: 'This register was used already, so it stays in its store' });
    if (others.some((other) => other.name.toLowerCase() === name.toLowerCase())) errors.push({ field: 'name', message: 'Another register of this store has this name' });
    if (others.some((other) => other.code === code)) errors.push({ field: 'code', message: 'Another register of this store has this code' });
    if (branch && (!old || old.code !== code || old.branchId !== branchId)) {
      const { taxNumber } = await db.model(Settings).findOne().orFail().lean();
      if (await otherSeries(db, branchId, branch.taxNumber || taxNumber, [code])) errors.push({ field: 'code', message: 'A store with another GSTIN uses this code, and their bill numbers would mix. Choose another one' });
    }
    if (errors.length) throw new AppError('VALIDATION_FAILED', { errors });
    try {
      await db.transaction(async (session) => {
        // Changes the register, so opening it at the same moment waits for this.
        await db.model(Register).updateOne({ _id: id }, { $set: { name, code, branchId, active } }, { upsert: !old, session });
        if (!active && await db.model(RegisterSession).exists({ registerId: id, status: 'open' }).session(session)) throw AppError.onField('VALIDATION_FAILED', 'active', 'Close this register first');
      });
    } catch (error) {
      if ((error as { code?: unknown }).code === 11000) throw AppError.onField('VALIDATION_FAILED', 'code', 'Another register of this store has this code');
      throw error;
    }
  }
}
