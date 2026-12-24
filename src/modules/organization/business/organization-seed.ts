import type { Model } from 'mongoose';
import { newId } from '../../../common/utils/uuid';
import type { BaseRecord } from '../../../database/base.schema';
import type { TenantDatabase } from '../../../database/tenant-databases.service';
import { Branch, Role, Settings, Staff, TaxRate, Unit } from '../../../database/tenant.schemas';
import type { User } from '../account/organization-user.schema';
import { findBusinessType } from './business-types';
import type { Tenant } from '../access/organization.schemas';

const ROLES = ['Owner', 'Manager', 'Cashier', 'Inventory', 'Accountant'].map((name) => ({ code: name.toLowerCase(), name }));

const UNITS = [
  { code: 'piece', name: 'Piece', decimals: 0 }, { code: 'box', name: 'Box', decimals: 0 }, { code: 'pack', name: 'Pack', decimals: 0 },
  { code: 'kg', name: 'Kilogram', decimals: 3 }, { code: 'g', name: 'Gram', decimals: 0 },
  { code: 'l', name: 'Litre', decimals: 3 }, { code: 'ml', name: 'Millilitre', decimals: 0 },
];

export const UNIT_CODES = UNITS.map((unit) => unit.code);

export const NO_TAX = { code: 'none', name: 'No tax', rateBps: 0 };
/** GST rates since 22 September 2025. The shop must confirm the rate of each product with its accountant. */
const GST = [5, 18, 40].map((percent) => ({ code: `gst_${percent}`, name: `GST ${percent}%`, rateBps: percent * 100 }));

/** Fills a new tenant database. Existing records are left alone, so it can run again. */
export async function seedStartingData(db: TenantDatabase, tenant: Tenant, owner: User) {
  const { phone, address, gstin, currency, timezone, inventoryStartDate, language, fiscalYearStartMonth } = tenant;
  await addMissing(db.model(Settings), '_id', [{
    _id: tenant._id, businessName: tenant.name, phone, address, taxNumber: gstin, currency, timezone, language,
    fiscalYearStartMonth, inventoryStartDate,
  }]);
  await addMissing(db.model(Branch), 'code', [{
    code: 'MAIN', name: 'Main Branch', businessType: tenant.businessType, phone, address, taxNumber: gstin,
    modules: findBusinessType(tenant.vertical, tenant.businessType)?.modules ?? [],
  }]);
  await addMissing(db.model(Role), 'code', ROLES);
  await addMissing(db.model(Unit), 'code', UNITS);
  await addMissing(db.model(TaxRate), 'code', address.country === 'IN' ? [NO_TAX, ...GST] : [NO_TAX]);
  await addMissing(db.model(Staff), 'userId', [{ userId: owner._id, name: owner.name, roles: ['owner'], allBranches: true }]);
}

async function addMissing<T extends BaseRecord>(model: Model<T>, key: keyof T & string, records: Partial<T>[]) {
  for (const record of records) {
    if (await model.exists({ [key]: record[key] } as object)) continue;
    try {
      await model.create({ _id: newId(), ...record });
    } catch (error) {
      // Another worker added it at the same moment.
      if ((error as { code?: unknown }).code !== 11000) throw error;
    }
  }
}
