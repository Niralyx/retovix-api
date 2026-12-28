import { Injectable, type OnModuleInit } from '@nestjs/common';
import type { ClientSession } from 'mongoose';
import { checkDto } from '../../common/http/validation';
import { newId } from '../../common/utils/uuid';
import type { TenantDatabase } from '../../database/tenant-databases.service';
import { Settings } from '../../database/tenant.schemas';
import { type Finish, ImportHandlers, type ImportHandler, type ImportLine, type ImportOptions } from '../imports/import-handlers';
import type { OpenBusiness } from '../organization/onboarding/setup-progress';
import { Sale } from '../sales/sales.schemas';
import { CustomerDto } from './customers.dto';
import { Customer } from './customers.schemas';
import { checkTaxNumber } from './customers.service';

/** Rows of an import as customers, found again by their phone number. One without a number is always new. */
@Injectable()
export class CustomerImport implements ImportHandler, OnModuleInit {
  readonly module = 'customers';
  readonly permission = 'customer.manage';

  constructor(private readonly handlers: ImportHandlers) {}

  onModuleInit() {
    this.handlers.register(this);
  }

  async check(db: TenantDatabase, keys: string[]) {
    const found = await db.model(Customer).find({ phone: { $in: keys.filter(Boolean) } }, { phone: 1 }).lean();
    return { existing: found.map(({ phone }) => phone), newNames: {} };
  }

  async open({ tenant, db }: OpenBusiness, { duplicates }: ImportOptions) {
    const { address } = await db.model(Settings).findById(tenant._id).orFail().lean();
    return async (lines: ImportLine[], finish: Finish) => {
      for (const { row, values } of lines) {
        const added = await checkDto(CustomerDto, { name: '', phone: '', taxNumber: '', address: '', ...values });
        checkTaxNumber(address.country, added.taxNumber);
        await db.transaction(async (session) => {
          const customers = db.model(Customer);
          const known = added.phone ? await customers.findOne({ phone: added.phone }, null, { session }).lean() : null;
          if (!known) {
            const recordId = newId();
            await customers.create([{ _id: recordId, ...added }], { session });
            return finish([{ row, result: 'added', recordId }], session);
          }
          if (duplicates === 'skip') return finish([{ row, result: 'skipped', message: `${known.name} has this number already` }], session);
          // Only what the row fills in.
          const changes = Object.fromEntries(Object.entries(added).filter(([, text]) => text));
          await customers.updateOne({ _id: known._id }, { $set: changes }, { session });
          return finish([{ row, result: 'updated' }], session);
        });
      }
    };
  }

  /** Who has bought something stays. */
  async undo(db: TenantDatabase, recordIds: string[], session: ClientSession) {
    const buyers = await db.model(Sale).distinct('customerId', { customerId: { $in: recordIds } }, { session });
    const kept = recordIds.filter((id) => buyers.includes(id));
    await db.model(Customer).deleteMany({ _id: { $in: recordIds.filter((id) => !kept.includes(id)) } }, { session });
    return kept;
  }
}
