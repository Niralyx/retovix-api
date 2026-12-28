import { Injectable } from '@nestjs/common';
import { AppError } from '../../common/errors/app-error';
import { currencyDigits, fromMinor } from '../../common/utils/money';
import { containing, phonePart } from '../../common/utils/search';
import type { TenantDatabase } from '../../database/tenant-databases.service';
import { type Address, Settings, Unit } from '../../database/tenant.schemas';
import { Product } from '../items/items.schemas';
import { inBranches } from '../organization/access/branch-access';
import type { CurrentBusinessInfo } from '../organization/access/business.guard';
import { RegisterSession } from '../registers/registers.schemas';
import { today } from '../stock/stock-items.service';
import { StockMovement } from '../stock/stock.schemas';
import { limitedTo, pageOf, paidBy } from './sale-filters.service';
import { totalsView } from './sale-quotes.service';
import type { SaleCustomerView, SalePageView, SalesQueryDto, SaleView, SellerView, SoldLineView } from './sales.dto';
import { Payment, Sale, type SaleCustomer, type SaleLine, SaleReturn, type SaleSeller } from './sales.schemas';

const PAGE = 25;

/** Saved bills. */
@Injectable()
export class SalesService {
  async list(business: CurrentBusinessInfo, query: SalesQueryDto): Promise<SalePageView> {
    const { db } = business;
    const { search, customerId, method, page } = query;
    const filter = { ...limitedTo(business, query, 'soldAt'), ...(customerId && { customerId }), ...(search && { $or: matching(search) }) };
    const [{ total, found: sales }, digits] = await Promise.all([pageOf(db.model(Sale), filter, { soldAt: -1, _id: -1 }, page, PAGE, method && paidBy(method, 'sale')), this.digits(business)]);
    const payments = await db.model(Payment).find({ saleId: { $in: sales.map(({ _id }) => _id) }, returnId: null }).lean();
    return {
      total, page, pageSize: PAGE,
      items: sales.map(({ _id, number, soldAt, branchName, registerName, cashierName, lines, totalMinor, refundedMinor, cancelled, customer }) => ({
        id: _id, number, soldAt: soldAt.toISOString(), branch: branchName, register: registerName, cashier: cashierName, customer: customer?.name ?? '', itemsCount: lines.length,
        methods: payments.filter(({ saleId }) => saleId === _id).map(({ method }) => method), total: fromMinor(totalMinor, digits), refunded: fromMinor(refundedMinor ?? 0, digits), cancelled: Boolean(cancelled),
      })),
    };
  }

  async view(business: CurrentBusinessInfo, id: string): Promise<SaleView> {
    const { db } = business;
    const [sale, payments, returns, { currency, timezone }] = await Promise.all([db.model(Sale).findOne({ _id: id, ...inBranches(business) }).lean(), db.model(Payment).find({ saleId: id, returnId: null }).lean(), db.model(SaleReturn).find({ saleId: id }).sort({ returnedAt: 1 }).lean(), this.settings(business)]);
    if (!sale) throw new AppError('NOT_FOUND');
    const digits = currencyDigits(currency);
    const [rules, session] = await Promise.all([returnRules(db, sale), db.model(RegisterSession).findById(sale.sessionId, { status: 1 }).lean()]);
    const money = (minor: number) => fromMinor(minor, digits);
    const { number, title, soldAt, branchName, registerName, cashierName, seller, customer, lines, taxInclusive, taxSplit, receivedMinor, changeMinor, cancelled } = sale;
    return {
      ...totalsView(lines, sale, { inclusive: taxInclusive, split: taxSplit }, digits),
      id, number, title, soldAt: soldAt.toISOString(), branch: branchName, register: registerName, cashier: cashierName,
      seller: sellerView(seller), customer: customerView(customer),
      lines: lines.map((line) => {
        const { returnable = true, counted = false, decimals = 3 } = rules.get(line.variantId) ?? {};
        return { ...soldLineView(line, digits), variantId: line.variantId, returned: (line.returnedMilli ?? 0) / 1000, returnable, counted, decimals };
      }),
      payments: payments.map(({ method, amountMinor, reference }) => ({ method, amount: money(amountMinor), reference })), received: money(receivedMinor), change: money(changeMinor),
      returns: returns.map(({ _id, number: creditNote, returnedAt, totalMinor }) => ({ id: _id, number: creditNote, returnedAt: returnedAt.toISOString(), total: money(totalMinor) })),
      cancelled: cancelled ? { at: cancelled.at.toISOString(), by: cancelled.byName, reason: cancelled.reason } : null,
      cancellable: !cancelled && !returns.length && session?.status === 'open' && sale.date === today(timezone),
    };
  }

  private settings({ tenant, db }: CurrentBusinessInfo) {
    return db.model(Settings).findById(tenant._id).orFail().lean();
  }

  private async digits(business: CurrentBusinessInfo) {
    return currencyDigits((await this.settings(business)).currency);
  }
}

export interface ReturnRule {
  returnable: boolean;
  /** It left the stock with the bill, so it can go back. */
  counted: boolean;
  decimals: number;
}
/** What the shop allows for each item of a bill. An item that was deleted since can come back. */
export async function returnRules(db: TenantDatabase, { _id, lines }: Sale): Promise<Map<string, ReturnRule>> {
  const [products, units, counted] = await Promise.all([
    db.model(Product).find({ _id: { $in: lines.map(({ productId }) => productId) } }, { returnable: 1, unitCode: 1 }).lean(), db.model(Unit).find().lean(), db.model(StockMovement).distinct('variantId', { refType: 'sale', refId: _id }),
  ]);
  return new Map(lines.map(({ variantId, productId }) => {
    const product = products.find((one) => one._id === productId);
    return [variantId, { returnable: product?.returnable !== false, counted: counted.includes(variantId), decimals: units.find(({ code }) => code === product?.unitCode)?.decimals ?? 3 }];
  }));
}

function matching(search: string) {
  const text = containing(search);
  const phone = phonePart(search);
  return [{ number: text }, { 'customer.name': text }, ...(phone ? [{ 'customer.phone': phone }] : [])];
}

type LineToShow = Omit<SaleLine, 'returnedMilli'>;
export function soldLineView({ name, sku, unit, hsnCode, quantityMilli, priceMinor, amountMinor, discountMinor, rateBps }: LineToShow, digits: number): SoldLineView {
  const money = (minor: number) => fromMinor(minor, digits);
  return { name, sku, unit, hsnCode, quantity: quantityMilli / 1000, price: money(priceMinor), amount: money(amountMinor), discount: money(discountMinor), taxRatePercent: rateBps / 100 };
}
/** Older bills have none. */
export const customerView = (customer?: SaleCustomer | null): SaleCustomerView | null => (customer ? { name: customer.name, phone: customer.phone, taxNumber: customer.taxNumber, address: customer.address } : null);
export const sellerView = ({ name, legalName, address, phone, taxNumber }: SaleSeller): SellerView => ({ name, legalName, address: addressLines(address), phone, taxNumber });
const addressLines = ({ street, line2, city, state, postalCode }: Address) => [street, line2, [city, [state, postalCode].filter(Boolean).join(' ')].filter(Boolean).join(', ')].filter(Boolean);
