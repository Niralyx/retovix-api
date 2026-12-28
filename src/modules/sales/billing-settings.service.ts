import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { Model } from 'mongoose';
import { toMinor } from '../../common/utils/money';
import { Settings } from '../../database/tenant.schemas';
import type { CurrentBusinessInfo } from '../organization/access/business.guard';
import { receiptOf, Tenant } from '../organization/access/organization.schemas';
import { saveStep } from '../organization/onboarding/setup-progress';
import { limitView, roundsTotal } from './sale-quotes.service';
import type { BillingSettingsDto } from './sales.dto';

@Injectable()
export class BillingSettingsService {
  constructor(@InjectModel(Tenant.name) private readonly tenants: Model<Tenant>) {}

  async get({ tenant, db }: CurrentBusinessInfo): Promise<BillingSettingsDto> {
    const settings = await db.model(Settings).findById(tenant._id).orFail().lean();
    return { roundTotal: roundsTotal(settings), discountLimit: limitView(settings.discountLimitBps), ...receiptOf(tenant) };
  }

  async save(business: CurrentBusinessInfo, { roundTotal, discountLimit, paper, lastLine }: BillingSettingsDto) {
    const before = receiptOf(business.tenant);
    const { tenant } = await saveStep(this.tenants, business, 'preferences', { roundTotal, ...(discountLimit !== undefined && { discountLimitBps: discountLimit === null ? null : toMinor(discountLimit, 2) }) }, { receipt: { paper: paper ?? before.paper, lastLine: lastLine ?? before.lastLine } });
    return this.get({ ...business, tenant });
  }
}
