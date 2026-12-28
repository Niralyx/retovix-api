import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { ClientSession, Model } from 'mongoose';
import { AppError, type FieldError } from '../../common/errors/app-error';
import { newId } from '../../common/utils/uuid';
import { Branch, Settings } from '../../database/tenant.schemas';
import type { CurrentBusinessInfo } from '../organization/access/business.guard';
import { Tenant } from '../organization/access/organization.schemas';
import { OrganizationBillingService } from '../organization/billing/organization-billing.service';
import { fits } from '../organization/billing/plans';
import { firstBranch } from '../organization/onboarding/setup-progress';
import { otherSeries } from '../registers/number-series';
import { Register, RegisterSession } from '../registers/registers.schemas';
import { HeldBill } from '../sales/sales.schemas';
import { StockBalance } from '../stock/stock.schemas';
import { isOtherState } from './gst-states';
import type { NewStoreDto, StoreDto, StoreStatusDto, StoresView } from './stores.dto';

const OPEN = { active: { $ne: false } };
type Business = Pick<CurrentBusinessInfo, 'tenant' | 'db'>;

/** The stores of a business. Plans are priced by the open ones, so a price is confirmed before it goes up. */
@Injectable()
export class StoresService {
  constructor(@InjectModel(Tenant.name) private readonly tenants: Model<Tenant>, private readonly billing: OrganizationBillingService) {}

  async list({ tenant, db }: Business): Promise<StoresView> {
    const [branches, settings, stock] = await Promise.all([
      db.model(Branch).find().sort({ createdAt: 1, _id: 1 }).lean(), db.model(Settings).findById(tenant._id).orFail().lean(),
      db.model(StockBalance).aggregate<{ _id: string; items: number }>([{ $match: { onHandMilli: { $gt: 0 } } }, { $group: { _id: '$branchId', items: { $sum: 1 } } }]),
    ]);
    const open = branches.filter(({ active }) => active !== false).length;
    // The plan and the owner console use this copy. Written here too, in case an earlier change stopped halfway.
    await this.tenants.updateOne({ _id: tenant._id, branchesCount: { $ne: open } }, { $set: { branchesCount: open } });
    return {
      country: tenant.address.country, taxNumber: settings.taxNumber, price: await this.billing.storePrice(tenant._id, open),
      stores: branches.map(({ _id, name, code, phone, address: { street, line2, city, state, postalCode }, taxNumber, openTime, closeTime, workingDays, active }) => ({
        id: _id, name, code, phone, street, line2, city, state, postalCode, taxNumber, openTime, closeTime, workingDays, active: active !== false,
        itemsInStock: stock.find((one) => one._id === _id)?.items ?? 0, wrongGstin: tenant.address.country === 'IN' && isOtherState(settings.taxNumber && (taxNumber || settings.taxNumber), state),
      })),
    };
  }

  async create(business: Business, { priceMinor, ...input }: NewStoreDto) {
    const { db } = business;
    await this.check(business, '', input, null);
    const { businessType, modules } = await firstBranch(db);
    await db.transaction(async (session) => {
      await this.acceptPrice(business, priceMinor, session);
      await db.model(Branch).create([{ _id: newId(), businessType, modules, ...this.record(business, input) }], { session });
    }).catch(orCodeTaken);
    return this.list(business);
  }

  async update(business: Business, id: string, input: StoreDto) {
    const { db } = business;
    const [old, count] = await Promise.all([db.model(Branch).findById(id).lean(), db.model(Branch).countDocuments()]);
    if (!old) throw new AppError('NOT_FOUND');
    await this.check(business, id, input, old);
    const { phone, address, taxNumber, ...rest } = this.record(business, input);
    // The only store is the same place as the business: these come from the business profile.
    await db.model(Branch).updateOne({ _id: id }, { $set: { ...rest, ...(count > 1 && { phone, address, taxNumber }) } }).catch(orCodeTaken);
    return this.list(business);
  }

  async setActive(business: Business, id: string, { active, priceMinor }: StoreStatusDto) {
    const { db } = business;
    const branch = await db.model(Branch).findById(id).lean();
    if (!branch) throw new AppError('NOT_FOUND');
    if ((branch.active !== false) === active) return this.list(business);
    if (active) {
      await db.transaction(async (session) => {
        await this.acceptPrice(business, priceMinor ?? 0, session);
        await db.model(Branch).updateOne({ _id: id }, { $set: { active } }, { session });
      });
    } else {
      await db.transaction(async (session) => {
        // Changes the other stores and the registers, so closing another store or opening a register at the same moment waits for this.
        const touched = { $set: { updatedAt: new Date() } };
        const { matchedCount } = await db.model(Branch).updateMany({ _id: { $ne: id }, ...OPEN }, touched, { session });
        if (!matchedCount) throw new AppError('LAST_STORE');
        await db.model(Register).updateMany({ branchId: id }, touched, { session });
        if (await db.model(RegisterSession).exists({ branchId: id, status: 'open' }).session(session)) throw new AppError('STORE_REGISTER_OPEN');
        if (await db.model(HeldBill).exists({ branchId: id }).session(session)) throw new AppError('STORE_HAS_HELD_BILLS');
        await db.model(Branch).updateOne({ _id: id }, { $set: { active } }, { session });
      });
    }
    return this.list(business);
  }

  /** One store more. The trial must not have ended, the plan must have room, and the price must be the one that was shown. */
  private async acceptPrice({ tenant, db }: Business, priceMinor: number, session: ClientSession) {
    // Changes the settings, so that two stores opened at the same moment wait for each other.
    await db.model(Settings).updateOne({ _id: tenant._id }, { $set: { updatedAt: new Date() } }, { session });
    const open = await db.model(Branch).countDocuments(OPEN).session(session);
    const { status, oneMoreMinor, maxStores } = await this.billing.storePrice(tenant._id, open);
    if (status === 'trial_ended') throw new AppError('PAYMENT_REQUIRED');
    if (!fits(open + 1, maxStores)) throw new AppError('PLAN_STORES_FULL');
    if (oneMoreMinor !== priceMinor) throw new AppError('PLAN_PRICE_CHANGED');
  }

  private record({ tenant }: Business, { street, line2, city, state, postalCode, ...rest }: StoreDto) {
    return { ...rest, address: { country: tenant.address.country, street, line2, city, state, postalCode } };
  }

  private async check({ tenant, db }: Business, id: string, { name, code, state, postalCode, taxNumber }: StoreDto, old: Branch | null) {
    const [others, settings, registers] = await Promise.all([
      db.model(Branch).find({ _id: { $ne: id } }).lean(), db.model(Settings).findById(tenant._id).orFail().lean(), db.model(Register).find({ branchId: id }).lean(),
    ]);
    const india = tenant.address.country === 'IN';
    const errors: FieldError[] = [];
    if (others.some((other) => other.name.toLowerCase() === name.toLowerCase())) errors.push({ field: 'name', message: 'Another store has this name' });
    if (others.some((other) => other.code === code)) errors.push({ field: 'code', message: 'Another store has this code' });
    if (india && postalCode && !/^[1-9]\d{5}$/.test(postalCode)) errors.push({ field: 'postalCode', message: 'Enter a 6 digit PIN code' });
    const placed = !old || ((old.taxNumber !== taxNumber || old.address.state !== state) && others.length > 0);
    if (placed) {
      const used = taxNumber || settings.taxNumber;
      if (taxNumber && !settings.taxNumber) errors.push({ field: 'taxNumber', message: 'Enter the GSTIN of the business first, under Taxes' });
      else if (india && isOtherState(used, state)) errors.push({ field: 'taxNumber', message: `Enter the GSTIN for ${state}. The one ${taxNumber ? 'above' : 'of the business'} is for another state` });
      else if (old) {
        const shared = await otherSeries(db, id, used, registers.map((register) => register.code));
        if (shared) errors.push({ field: 'taxNumber', message: `Register ${shared} also exists in a store with another GSTIN. Change its code first` });
      }
    }
    if (errors.length) throw new AppError('VALIDATION_FAILED', { errors });
  }
}

/** Someone else saved the same code in the same moment. */
function orCodeTaken(error: unknown): never {
  throw (error as { code?: unknown }).code === 11000 ? AppError.onField('VALIDATION_FAILED', 'code', 'Another store has this code') : error;
}
