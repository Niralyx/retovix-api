import { Injectable } from '@nestjs/common';
import { AppError, type FieldError } from '../../common/errors/app-error';
import { currencyDigits, fitsCurrency, fromMinor, toMinor } from '../../common/utils/money';
import { Settings, TaxRate, Unit } from '../../database/tenant.schemas';
import { Product, ProductVariant } from '../items/items.schemas';
import { inBranches } from '../organization/access/branch-access';
import type { CurrentBusinessInfo } from '../organization/access/business.guard';
import { RegisterSession } from '../registers/registers.schemas';
import { quantityProblem } from '../stock/stock-items.service';
import { StockBalance } from '../stock/stock.schemas';
import { checkDiscountLimit, type Discount, DiscountOverLimit, DiscountTooHigh, type PricedLine, priceSale, roundTo, taxSummary } from './sale-math';
import type { DiscountDto, QuoteDto, QuoteView } from './sales.dto';

/** A shop in India charges GST only with a GSTIN, and never in the composition scheme. */
export function taxState({ address, taxNumber, gst }: Settings) {
  if (address.country !== 'IN') return 'charged';
  if (!taxNumber) return 'no_gstin';
  return gst?.registrationType === 'composition' ? 'composition' : 'charged';
}
export const variantName = ({ name }: Pick<Product, 'name'>, { options }: Pick<ProductVariant, 'options'>) => (options.length ? `${name} (${options.join(' / ')})` : name);

/** Shops with rupees round to whole ones, until they switch it off. */
export const roundsTotal = ({ roundTotal, currency }: Pick<Settings, 'roundTotal' | 'currency'>) => roundTotal ?? currency === 'INR';

export const limitView = (limitBps: number | null | undefined) => (typeof limitBps === 'number' ? limitBps / 100 : null);
/** The most discount this person may give, in hundredths of a percent. Null: no limit. */
export const discountLimit = ({ can }: Pick<CurrentBusinessInfo, 'can'>, { discountLimitBps }: Pick<Settings, 'discountLimitBps'>) => (can('sale.discount') ? null : discountLimitBps ?? null);

/** Prices a bill from what is saved now: nothing about money is taken from the browser. */
@Injectable()
export class SaleQuotesService {
  async session(business: CurrentBusinessInfo, id: string) {
    const session = await business.db.model(RegisterSession).findOne({ _id: id, ...inBranches(business) }).lean();
    if (!session) throw new AppError('NOT_FOUND');
    if (session.status !== 'open') throw new AppError('REGISTER_NOT_OPEN');
    return session;
  }

  async quote(business: CurrentBusinessInfo, input: QuoteDto): Promise<QuoteView> {
    const session = await this.session(business, input.sessionId);
    const { lines, digits, rules, totals } = await this.price(business, input);
    const balances = await business.db.model(StockBalance).find({ branchId: session.branchId, variantId: { $in: lines.map(({ variantId }) => variantId) } }).lean();
    const money = (minor: number) => fromMinor(minor, digits);
    return {
      ...totalsView(lines, totals, rules, digits),
      lines: lines.map(({ variantId, tracked, priceMinor, amountMinor, discountMinor, ownDiscountMinor }) => ({
        variantId, price: money(priceMinor), amount: money(amountMinor), discount: money(discountMinor), net: money(amountMinor - ownDiscountMinor),
        onHand: tracked ? (balances.find((balance) => balance.variantId === variantId)?.onHandMilli ?? 0) / 1000 : null,
      })),
    };
  }

  async price(business: CurrentBusinessInfo, { lines, discount }: QuoteDto) {
    const { tenant, db } = business;
    const [variants, settings, units, rates] = await Promise.all([
      db.model(ProductVariant).find({ _id: { $in: lines.map(({ variantId }) => variantId) } }).lean(), db.model(Settings).findById(tenant._id).orFail().lean(), db.model(Unit).find().lean(), db.model(TaxRate).find().lean(),
    ]);
    const products = await db.model(Product).find({ _id: { $in: variants.map(({ productId }) => productId) } }).lean();
    const digits = currencyDigits(settings.currency);
    const taxed = taxState(settings) === 'charged';
    const rules = { inclusive: settings.tax?.inclusive ?? true, split: settings.address.country === 'IN' };
    const limit = discountLimit(business, settings);
    const errors: FieldError[] = [];
    const discountOf = (field: string, given: DiscountDto | null): Discount | null => {
      if (!given?.value) return null;
      const { type, value } = given;
      if (type === 'percent' && (value > 100 || !fitsCurrency(value, 2))) errors.push({ field, message: 'Enter 0 to 100 percent' });
      else if (type === 'amount' && !fitsCurrency(value, digits)) errors.push({ field, message: digits ? `Use at most ${digits} digits after the point` : 'Use a whole number' });
      return { type, value: toMinor(value, type === 'percent' ? 2 : digits) };
    };

    const found = lines.flatMap(({ variantId, quantity, discount: own }, i) => {
      const problem = (field: string, message: string) => {
        errors.push({ field: `lines.${i}.${field}`, message });
        return [];
      };
      const variant = variants.find(({ _id }) => _id === variantId);
      const product = products.find(({ _id }) => _id === variant?.productId);
      const priceMinor = variant?.sellingMinor ?? product?.sellingMinor ?? null;
      if (!variant || !product?.active || !product.forSale || priceMinor === null) return problem('variantId', 'This item is not for sale any more. Remove it');
      if (lines.findIndex((line) => line.variantId === variantId) < i) return problem('variantId', 'This item is already in the bill');
      const rate = product.taxRateId ? rates.find(({ _id }) => _id === product.taxRateId) : { name: '', rateBps: 0 };
      if (taxed && !rate) return problem('variantId', 'The tax of this item was deleted. Choose another one in the item');
      const unit = units.find(({ code }) => code === product.unitCode);
      const wrong = quantityProblem(quantity, { decimals: unit?.decimals ?? 3, unit: unit?.name ?? '' });
      if (wrong) return problem('quantity', wrong);
      return [{
        variantId, productId: product._id, name: variantName(product, variant), sku: variant.sku, unit: unit?.name ?? '', decimals: unit?.decimals ?? 3, hsnCode: product.hsnCode, tracked: product.tracked,
        unitCostMinor: variant.costMinor ?? product.costMinor ?? 0, priceMinor, quantityMilli: Math.round(quantity * 1000), discount: discountOf(`lines.${i}.discount`, own),
        taxName: taxed ? (rate?.name ?? '') : '', rateBps: taxed ? (rate?.rateBps ?? 0) : 0,
      }];
    });
    const onBill = discountOf('discount', discount);
    if (errors.length) throw new AppError('VALIDATION_FAILED', { errors });
    try {
      const priced = priceSale(found, onBill, rules);
      const own = onBill ? priceSale(found, null, rules) : priced;
      const all = found.map((line, i) => ({ ...line, ...(priced[i] as PricedLine), ownDiscountMinor: own[i]?.discountMinor ?? 0 }));
      if (limit !== null) checkDiscountLimit(all, limit);
      const add = (field: 'amountMinor' | 'discountMinor' | 'taxMinor' | 'totalMinor') => all.reduce((sum, line) => sum + line[field], 0);
      const exact = add('totalMinor');
      const roundToMinor = roundsTotal(settings) ? 10 ** digits : 1;
      const totalMinor = roundTo(exact, roundToMinor);
      return { lines: all, digits, rules, settings, totals: { amountMinor: add('amountMinor'), discountMinor: add('discountMinor'), taxMinor: add('taxMinor'), roundingMinor: totalMinor - exact, roundToMinor, totalMinor } };
    } catch (error) {
      if (error instanceof DiscountTooHigh || error instanceof DiscountOverLimit) {
        const message = error instanceof DiscountTooHigh ? 'The discount is higher than the amount' : limit ? `You can give at most ${limit / 100}% discount` : 'You cannot give discounts';
        throw AppError.onField('VALIDATION_FAILED', error.line === null ? 'discount' : `lines.${error.line}.discount`, message);
      }
      throw error;
    }
  }
}

/** Bills from before the rounding have none. */
type Totals = Record<'amountMinor' | 'discountMinor' | 'taxMinor' | 'totalMinor', number> & { roundingMinor?: number };
/** The part below the lines, the same for a quote and a saved bill. */
export function totalsView(lines: Parameters<typeof taxSummary>[0], { amountMinor, discountMinor, taxMinor, roundingMinor = 0, totalMinor }: Totals, { inclusive, split }: { inclusive: boolean; split: boolean }, digits: number) {
  const money = (minor: number) => fromMinor(minor, digits);
  return {
    subtotal: money(amountMinor), discount: money(discountMinor), taxInclusive: inclusive, tax: money(taxMinor), rounding: money(roundingMinor), total: money(totalMinor),
    taxes: taxSummary(lines, split).map((tax) => ({ name: tax.name, ratePercent: tax.rateBps / 100, taxable: money(tax.taxableMinor), amount: money(tax.taxMinor) })),
  };
}
