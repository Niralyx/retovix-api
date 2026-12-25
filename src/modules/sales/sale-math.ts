import { mulDiv } from '../stock/stock-ledger';

/** Amount in the smallest money unit, or percent in hundredths. */
export interface Discount {
  type: 'amount' | 'percent';
  value: number;
}
export interface LineToPrice {
  priceMinor: number;
  quantityMilli: number;
  discount: Discount | null;
  rateBps: number;
}
export interface PricedLine {
  /** Price × quantity */
  amountMinor: number;
  /** Its own discount and its part of the discount on the bill. */
  discountMinor: number;
  taxableMinor: number;
  taxMinor: number;
  totalMinor: number;
}
export interface TaxRules {
  /** The prices already contain the tax. */
  inclusive: boolean;
  /** India: CGST and SGST, each half of the rate and always the same amount. */
  split: boolean;
}

export class DiscountTooHigh extends Error {
  /** Position of the line; null is the discount on the bill. */
  constructor(readonly line: number | null) {
    super('The discount is higher than the amount');
  }
}

const discountOf = (discount: Discount | null, amount: number) => (!discount ? 0 : discount.type === 'percent' ? mulDiv(amount, discount.value, 10_000) : discount.value);
const sum = (numbers: number[]) => numbers.reduce((all, one) => all + one, 0);

/** The only place that calculates a bill. Everything is a whole number in the smallest money unit, rounded half up. */
export function priceSale(lines: LineToPrice[], billDiscount: Discount | null, { inclusive, split }: TaxRules): PricedLine[] {
  const own = lines.map(({ priceMinor, quantityMilli, discount }, i) => {
    const amountMinor = mulDiv(priceMinor, quantityMilli, 1000);
    const discountMinor = discountOf(discount, amountMinor);
    if (discountMinor > amountMinor) throw new DiscountTooHigh(i);
    return { amountMinor, discountMinor };
  });
  const left = own.map(({ amountMinor, discountMinor }) => amountMinor - discountMinor);
  const onBill = discountOf(billDiscount, sum(left));
  if (onBill > sum(left)) throw new DiscountTooHigh(null);
  const shares = share(onBill, left);
  return own.map(({ amountMinor, discountMinor }, i) => {
    const discount = discountMinor + (shares[i] ?? 0);
    const amount = amountMinor - discount;
    const rate = lines[i]?.rateBps ?? 0;
    const base = inclusive ? 10_000 + rate : 10_000;
    const taxMinor = split ? 2 * mulDiv(amount, rate, 2 * base) : mulDiv(amount, rate, base);
    const taxableMinor = inclusive ? amount - taxMinor : amount;
    return { amountMinor, discountMinor: discount, taxableMinor, taxMinor, totalMinor: taxableMinor + taxMinor };
  });
}

/** By value. What rounding leaves over goes to the largest lines, one unit each, so that the parts add up exactly. */
function share(total: number, amounts: number[]) {
  const all = sum(amounts);
  const parts = amounts.map((amount) => (all ? Number((BigInt(total) * BigInt(amount)) / BigInt(all)) : 0));
  const rest = total - sum(parts);
  const largest = amounts.map((_, i) => i).sort((a, b) => (amounts[b] ?? 0) - (amounts[a] ?? 0)).slice(0, rest);
  return parts.map((part, i) => (largest.includes(i) ? part + 1 : part));
}

export interface TaxLine {
  taxName: string;
  rateBps: number;
  taxableMinor: number;
  taxMinor: number;
}

/** The taxes of a bill by rate, as they are printed. */
export function taxSummary(lines: TaxLine[], split: boolean) {
  const taxed = lines.filter(({ rateBps }) => rateBps > 0);
  const same = (a: TaxLine, b: TaxLine) => a.rateBps === b.rateBps && (split || a.taxName === b.taxName);
  return taxed.filter((line, i) => taxed.findIndex((other) => same(line, other)) === i).sort((a, b) => a.rateBps - b.rateBps).flatMap((first) => {
    const group = taxed.filter((line) => same(first, line));
    const taxableMinor = sum(group.map((line) => line.taxableMinor));
    const taxMinor = sum(group.map((line) => line.taxMinor));
    const { rateBps, taxName } = first;
    return split ? ['CGST', 'SGST'].map((name) => ({ name, rateBps: rateBps / 2, taxableMinor, taxMinor: taxMinor / 2 })) : [{ name: taxName, rateBps, taxableMinor, taxMinor }];
  });
}

/** "26-27" for a year that starts in April, "2026" for one that starts in January. */
export function financialYear(date: string, startMonth: number) {
  const [year = 0, month = 0] = date.split('-').map(Number);
  if (startMonth === 1) return String(year);
  const start = month >= startMonth ? year : year - 1;
  return [start, start + 1].map((one) => String(one % 100).padStart(2, '0')).join('-');
}
