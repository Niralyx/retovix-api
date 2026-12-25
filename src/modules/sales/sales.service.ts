import { Injectable } from '@nestjs/common';
import { AppError } from '../../common/errors/app-error';
import { currencyDigits, fromMinor } from '../../common/utils/money';
import { type Address, Settings } from '../../database/tenant.schemas';
import type { CurrentBusinessInfo } from '../organization/access/business.guard';
import { totalsView } from './sale-quotes.service';
import type { SalePageView, SalesQueryDto, SaleView } from './sales.dto';
import { Payment, Sale } from './sales.schemas';

const PAGE = 25;

/** Saved bills. */
@Injectable()
export class SalesService {
  async list(business: CurrentBusinessInfo, { search, page }: SalesQueryDto): Promise<SalePageView> {
    const { db } = business;
    const filter = search ? { number: new RegExp(search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i') } : {};
    const [total, sales, digits] = await Promise.all([db.model(Sale).countDocuments(filter), db.model(Sale).find(filter).sort({ soldAt: -1, _id: -1 }).skip((page - 1) * PAGE).limit(PAGE).lean(), this.digits(business)]);
    const payments = await db.model(Payment).find({ saleId: { $in: sales.map(({ _id }) => _id) } }).lean();
    return {
      total, page, pageSize: PAGE,
      items: sales.map(({ _id, number, soldAt, branchName, registerName, cashierName, lines, totalMinor }) => ({
        id: _id, number, soldAt: soldAt.toISOString(), branch: branchName, register: registerName, cashier: cashierName, itemsCount: lines.length,
        methods: payments.filter(({ saleId }) => saleId === _id).map(({ method }) => method), total: fromMinor(totalMinor, digits),
      })),
    };
  }

  async view(business: CurrentBusinessInfo, id: string): Promise<SaleView> {
    const { db } = business;
    const [sale, payments, digits] = await Promise.all([db.model(Sale).findById(id).lean(), db.model(Payment).find({ saleId: id }).lean(), this.digits(business)]);
    if (!sale) throw new AppError('NOT_FOUND');
    const money = (minor: number) => fromMinor(minor, digits);
    const { number, title, soldAt, branchName, registerName, cashierName, seller, lines, taxInclusive, taxSplit, receivedMinor, changeMinor } = sale;
    return {
      ...totalsView(lines, sale, { inclusive: taxInclusive, split: taxSplit }, digits),
      id, number, title, soldAt: soldAt.toISOString(), branch: branchName, register: registerName, cashier: cashierName,
      seller: { name: seller.name, legalName: seller.legalName, address: addressLines(seller.address), phone: seller.phone, taxNumber: seller.taxNumber },
      lines: lines.map(({ name, sku, unit, hsnCode, quantityMilli, priceMinor, amountMinor, discountMinor, rateBps }) => ({
        name, sku, unit, hsnCode, quantity: quantityMilli / 1000, price: money(priceMinor), amount: money(amountMinor), discount: money(discountMinor), taxRatePercent: rateBps / 100,
      })),
      payments: payments.map(({ method, amountMinor, reference }) => ({ method, amount: money(amountMinor), reference })), received: money(receivedMinor), change: money(changeMinor),
    };
  }

  private async digits({ tenant, db }: CurrentBusinessInfo) {
    return currencyDigits((await db.model(Settings).findById(tenant._id).orFail().lean()).currency);
  }
}

const addressLines = ({ street, line2, city, state, postalCode }: Address) => [street, line2, [city, [state, postalCode].filter(Boolean).join(' ')].filter(Boolean).join(', ')].filter(Boolean);
