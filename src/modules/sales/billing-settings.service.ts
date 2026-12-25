import { Injectable } from '@nestjs/common';
import { Settings } from '../../database/tenant.schemas';
import type { CurrentBusinessInfo } from '../organization/access/business.guard';
import { roundsTotal } from './sale-quotes.service';
import type { BillingSettingsDto } from './sales.dto';

@Injectable()
export class BillingSettingsService {
  async get({ tenant, db }: CurrentBusinessInfo): Promise<BillingSettingsDto> {
    return { roundTotal: roundsTotal(await db.model(Settings).findById(tenant._id).orFail().lean()) };
  }

  async save(business: CurrentBusinessInfo, { roundTotal }: BillingSettingsDto) {
    await business.db.model(Settings).updateOne({ _id: business.tenant._id }, { $set: { roundTotal } });
    return this.get(business);
  }
}
