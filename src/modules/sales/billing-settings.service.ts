import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { Model } from 'mongoose';
import { Settings } from '../../database/tenant.schemas';
import type { CurrentBusinessInfo } from '../organization/access/business.guard';
import { Tenant } from '../organization/access/organization.schemas';
import { saveStep } from '../organization/onboarding/setup-progress';
import { roundsTotal } from './sale-quotes.service';
import type { BillingSettingsDto } from './sales.dto';

@Injectable()
export class BillingSettingsService {
  constructor(@InjectModel(Tenant.name) private readonly tenants: Model<Tenant>) {}

  async get({ tenant, db }: CurrentBusinessInfo): Promise<BillingSettingsDto> {
    return { roundTotal: roundsTotal(await db.model(Settings).findById(tenant._id).orFail().lean()) };
  }

  async save(business: CurrentBusinessInfo, { roundTotal }: BillingSettingsDto) {
    await saveStep(this.tenants, business, 'preferences', { roundTotal });
    return this.get(business);
  }
}
