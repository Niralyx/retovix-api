import { Injectable } from '@nestjs/common';
import { AppError } from '../../common/errors/app-error';
import { currencyDigits, fromMinor } from '../../common/utils/money';
import { containing, phonePart } from '../../common/utils/search';
import { newId } from '../../common/utils/uuid';
import { Settings } from '../../database/tenant.schemas';
import { inBranches } from '../organization/access/branch-access';
import type { CurrentBusinessInfo } from '../organization/access/business.guard';
import { GSTIN } from '../organization/business/organization-setup.dto';
import { Sale } from '../sales/sales.schemas';
import type { CustomerDto, CustomerPageView, CustomersQueryDto, CustomerView } from './customers.dto';
import { Customer } from './customers.schemas';

const PAGE = 25;

@Injectable()
export class CustomersService {
  async list(business: CurrentBusinessInfo, { search, page }: CustomersQueryDto): Promise<CustomerPageView> {
    const customers = business.db.model(Customer);
    const filter = search ? { $or: matching(search) } : {};
    const [total, found] = await Promise.all([customers.countDocuments(filter), customers.find(filter).collation({ locale: 'en', strength: 2 }).sort({ name: 1, _id: 1 }).skip((page - 1) * PAGE).limit(PAGE).lean()]);
    return { items: await this.withBills(business, found), total, page, pageSize: PAGE };
  }

  async view(business: CurrentBusinessInfo, id: string): Promise<CustomerView> {
    const customer = await business.db.model(Customer).findById(id).lean();
    const [view] = customer ? await this.withBills(business, [customer]) : [];
    if (!view) throw new AppError('NOT_FOUND');
    return view;
  }

  async create(business: CurrentBusinessInfo, input: CustomerDto) {
    const id = newId();
    await this.save(business, id, input, () => business.db.model(Customer).create({ _id: id, ...input }));
    return this.view(business, id);
  }

  async update(business: CurrentBusinessInfo, id: string, input: CustomerDto) {
    const { name, phone, taxNumber, address } = input;
    const { matchedCount } = await this.save(business, id, input, () => business.db.model(Customer).updateOne({ _id: id }, { $set: { name, phone, taxNumber, address } }));
    if (!matchedCount) throw new AppError('NOT_FOUND');
    return this.view(business, id);
  }

  /** Bills keep the name and number that they were printed with. */
  async remove({ db }: CurrentBusinessInfo, id: string) {
    const { deletedCount } = await db.model(Customer).deleteOne({ _id: id });
    if (!deletedCount) throw new AppError('NOT_FOUND');
  }

  private async save<T>({ tenant, db }: CurrentBusinessInfo, id: string, { phone, taxNumber }: CustomerDto, write: () => Promise<T>) {
    const { address } = await db.model(Settings).findById(tenant._id).orFail().lean();
    checkTaxNumber(address.country, taxNumber);
    try {
      return await write();
    } catch (error) {
      if ((error as { code?: unknown }).code !== 11000) throw error;
      const other = await db.model(Customer).findOne({ phone, _id: { $ne: id } }).lean();
      throw AppError.onField('VALIDATION_FAILED', 'phone', other ? `${other.name} has this number already` : 'Another customer has this number already');
    }
  }

  private async withBills(business: CurrentBusinessInfo, customers: Customer[]): Promise<CustomerView[]> {
    const { tenant, db } = business;
    const [settings, sums] = await Promise.all([
      db.model(Settings).findById(tenant._id).orFail().lean(),
      db.model(Sale).aggregate<{ _id: string; bills: number; spentMinor: number; last: Date }>([
        { $match: { customerId: { $in: customers.map(({ _id }) => _id) }, cancelled: null, ...inBranches(business) } },
        { $group: { _id: '$customerId', bills: { $sum: 1 }, spentMinor: { $sum: { $subtract: ['$totalMinor', { $ifNull: ['$refundedMinor', 0] }] } }, last: { $max: '$soldAt' } } },
      ]),
    ]);
    const digits = currencyDigits(settings.currency);
    return customers.map(({ _id, name, phone, taxNumber, address }) => {
      const sum = sums.find((one) => one._id === _id);
      return { id: _id, name, phone, taxNumber, address, bills: sum?.bills ?? 0, spent: fromMinor(sum?.spentMinor ?? 0, digits), lastBillAt: sum?.last.toISOString() ?? null };
    });
  }
}

export function checkTaxNumber(country: string, taxNumber: string) {
  if (taxNumber && country === 'IN' && !GSTIN.test(taxNumber)) throw AppError.onField('VALIDATION_FAILED', 'taxNumber', 'Enter a valid 15 digit GSTIN number');
}

function matching(search: string) {
  const text = containing(search);
  const phone = phonePart(search);
  return [{ name: text }, { taxNumber: text }, ...(phone ? [{ phone }] : [])];
}
