import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { Model } from 'mongoose';
import { AppError } from '../../../common/errors/app-error';
import { newId } from '../../../common/utils/uuid';
import type { TenantDatabase } from '../../../database/tenant-databases.service';
import { type DefaultTax, Settings, TaxRate } from '../../../database/tenant.schemas';
import type { CurrentBusinessInfo } from '../access/business.guard';
import { Tenant } from '../access/organization.schemas';
import { NO_TAX } from '../business/organization-seed';
import { saveStep, updateFirstBranch } from '../onboarding/setup-progress';
import type { DefaultTaxDto, GstSettingsDto, GstSettingsView, TaxRateDto, TaxRatesView, UpdateTaxRateDto } from './taxes.dto';

/** The step of the first setup that the GST settings are. */
const SETUP_STEP = 'tax';
/** "No tax" is for exempt products and always there, so it is not in the list. */
const editable = { code: { $ne: NO_TAX.code } };
type Business = Pick<CurrentBusinessInfo, 'tenant' | 'db'>;

/** Taxes of a shop, in its own database. */
@Injectable()
export class TaxesService {
  constructor(@InjectModel(Tenant.name) private readonly tenants: Model<Tenant>) {}

  async gst({ tenant, db }: Business) {
    return toGstView(await db.model(Settings).findById(tenant._id).orFail());
  }

  async saveGst(business: Business, input: GstSettingsDto) {
    const { registered, registrationType = 'regular', legalName, tradeName, registeredOn } = input;
    const gstin = registered ? (input.gstin ?? '') : '';
    const changes = registered
      ? { taxNumber: gstin, legalName: legalName ?? '', gst: { registrationType, tradeName: tradeName ?? '', registeredOn: registeredOn ?? '' } }
      // Without a registration a shop may not charge GST. The other details stay for the next time.
      : { taxNumber: '', 'tax.enabled': false, 'tax.rateBps': 0, 'tax.name': '', 'tax.taxRateId': '' };
    const { tax } = await business.db.model(Settings).findById(business.tenant._id).orFail();
    const { settings } = await saveStep(this.tenants, business, SETUP_STEP, { ...(!registered && { 'tax.inclusive': tax?.inclusive ?? true }), ...changes }, { gstin });
    if (business.tenant.branchesCount === 1) await updateFirstBranch(business.db, { taxNumber: gstin });
    return toGstView(settings);
  }

  async list({ tenant, db }: Business): Promise<TaxRatesView> {
    const [{ tax }, rates] = await Promise.all([
      db.model(Settings).findById(tenant._id).orFail(), db.model(TaxRate).find(editable).sort({ rateBps: 1, name: 1 }),
    ]);
    const defaultId = defaultRate(rates, tax)?._id;
    return {
      rates: rates.map(({ _id, name, rateBps, active }) => ({ id: _id, name, ratePercent: rateBps / 100, active, isDefault: _id === defaultId })),
      pricesIncludeTax: tax?.inclusive ?? true,
    };
  }

  async create(business: Business, { name, ratePercent }: TaxRateDto) {
    await this.requireFreeName(business.db, name);
    const id = newId();
    await business.db.model(TaxRate).create({ _id: id, code: id, name, rateBps: toBps(ratePercent) });
    return this.list(business);
  }

  async update(business: Business, id: string, { name, ratePercent, active }: UpdateTaxRateDto) {
    const { tenant, db } = business;
    const { rate, isDefault } = await this.find(business, id);
    if (isDefault && active === false) throw new AppError('DEFAULT_TAX_IN_USE');
    if (name !== undefined) await this.requireFreeName(db, name, id);
    if (name !== undefined) rate.name = name;
    if (ratePercent !== undefined) rate.rateBps = toBps(ratePercent);
    if (active !== undefined) rate.active = active;
    await rate.save();
    if (isDefault) await db.model(Settings).updateOne({ _id: tenant._id }, { $set: { 'tax.taxRateId': id, 'tax.name': rate.name, 'tax.rateBps': rate.rateBps } });
    return this.list(business);
  }

  async remove(business: Business, id: string) {
    const { rate, isDefault } = await this.find(business, id);
    if (isDefault) throw new AppError('DEFAULT_TAX_IN_USE');
    await rate.deleteOne();
    return this.list(business);
  }

  async saveDefault(business: Business, { taxRateId, pricesIncludeTax }: DefaultTaxDto) {
    const { tenant, db } = business;
    const rate = taxRateId === null ? null : await db.model(TaxRate).findOne({ ...editable, _id: taxRateId, active: { $ne: false } });
    if (taxRateId !== null && !rate) throw AppError.onField('VALIDATION_FAILED', 'taxRateId', 'Select an active tax');
    const tax: DefaultTax = { enabled: Boolean(rate), taxRateId: rate?._id ?? '', name: rate?.name ?? '', rateBps: rate?.rateBps ?? 0, inclusive: pricesIncludeTax };
    await db.model(Settings).updateOne({ _id: tenant._id }, { $set: { tax } });
    return this.list(business);
  }

  private async find({ tenant, db }: Business, id: string) {
    const [settings, rates] = await Promise.all([db.model(Settings).findById(tenant._id).orFail(), db.model(TaxRate).find(editable)]);
    const rate = rates.find(({ _id }) => _id === id);
    if (!rate) throw new AppError('NOT_FOUND');
    return { rate, isDefault: defaultRate(rates, settings.tax)?._id === id };
  }

  private async requireFreeName(db: TenantDatabase, name: string, exceptId = '') {
    const rates = await db.model(TaxRate).find({ _id: { $ne: exceptId } });
    if (rates.some((rate) => rate.name.toLowerCase() === name.toLowerCase())) {
      throw AppError.onField('VALIDATION_FAILED', 'name', 'Another tax has this name');
    }
  }
}

const toBps = (percent: number) => Math.round(percent * 100);

/** A default from before rates could be chosen has only a percentage. */
const defaultRate = <R extends { _id: string; rateBps: number }>(rates: R[], tax: DefaultTax | undefined) =>
  tax?.enabled ? rates.find((rate) => (tax.taxRateId ? rate._id === tax.taxRateId : rate.rateBps === tax.rateBps)) : undefined;

function toGstView({ taxNumber, legalName, gst }: Settings): GstSettingsView {
  return {
    registered: Boolean(taxNumber), gstin: taxNumber, legalName,
    registrationType: gst.registrationType, tradeName: gst.tradeName, registeredOn: gst.registeredOn || null,
  };
}
