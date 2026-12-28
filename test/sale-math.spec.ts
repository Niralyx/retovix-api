import { checkDiscountLimit, DiscountOverLimit, DiscountTooHigh, financialYear, type LineToPrice, numberSeries, priceSale, returnPart, returnRounding, roundTo, taxSummary } from '../src/modules/sales/sale-math';

const line = (priceMinor: number, quantityMilli: number, rateBps = 0, discount: LineToPrice['discount'] = null): LineToPrice => ({ priceMinor, quantityMilli, rateBps, discount });
const india = { inclusive: true, split: true };
const total = (lines: { totalMinor: number }[]) => lines.reduce((sum, { totalMinor }) => sum + totalMinor, 0);

it('allows a discount up to the limit, also when every line is rounded up', () => {
  const given = (amountMinor: number, ownDiscountMinor: number, discountMinor = ownDiscountMinor) => ({ amountMinor, ownDiscountMinor, discountMinor });
  // 10% of 0.05 is 0.005, rounded up to 0.01 on each of the three lines.
  expect(() => checkDiscountLimit([given(5, 1), given(5, 1), given(5, 1)], 1000)).not.toThrow();
  expect(() => checkDiscountLimit([given(1000, 100), given(1000, 0, 100)], 1000)).not.toThrow();
  const problem = (lines: Parameters<typeof checkDiscountLimit>[0], limit: number) => {
    try { checkDiscountLimit(lines, limit); } catch (error) { return error instanceof DiscountOverLimit ? error.line : error; }
    return undefined;
  };
  expect(problem([given(1000, 100), given(1000, 101)], 1000)).toBe(1);
  expect(problem([given(1000, 100), given(1000, 0, 101)], 1000)).toBeNull();
  expect(problem([given(1000, 1)], 0)).toBe(0);
});

it('takes the tax out of an inclusive price, in two equal halves', () => {
  // 1.5 kg at 90.00 with 5%: 135.00 × 5 ÷ 105 ÷ 2 = 3.2143 each
  expect(priceSale([line(9000, 1500, 500)], null, india)).toEqual([{ amountMinor: 13500, discountMinor: 0, taxableMinor: 12858, taxMinor: 642, totalMinor: 13500 }]);
  expect(priceSale([line(9000, 1500, 500)], null, { inclusive: true, split: false })[0]).toMatchObject({ taxMinor: 643, taxableMinor: 12857 });
});

it('adds the tax to an exclusive price', () => {
  // 135.00 × 2.5% = 3.375, rounded up to 3.38 each
  expect(priceSale([line(9000, 1500, 500)], null, { inclusive: false, split: true })[0]).toMatchObject({ taxableMinor: 13500, taxMinor: 676, totalMinor: 14176 });
  expect(priceSale([line(9000, 1500, 500)], null, { inclusive: false, split: false })[0]).toMatchObject({ taxMinor: 675, totalMinor: 14175 });
});

it('shares the discount of the bill so that the parts add up exactly', () => {
  const thirds = priceSale([line(1000, 1000), line(1000, 1000), line(1000, 1000)], { type: 'amount', value: 1000 }, india);
  expect(thirds.map(({ discountMinor }) => discountMinor)).toEqual([334, 333, 333]);
  // More to share than any single line has: no line may go below 0.
  expect(priceSale([line(1, 1000), line(1, 1000), line(1, 1000)], { type: 'amount', value: 2 }, india).map(({ totalMinor }) => totalMinor)).toEqual([0, 0, 1]);
  expect(total(priceSale([line(5000, 1000, 1800, { type: 'percent', value: 1000 }), line(2500, 2000)], { type: 'percent', value: 500 }, india))).toBe(9025);
  expect(total(priceSale([line(1234, 1000, 1800)], { type: 'percent', value: 10_000 }, india))).toBe(0);
  let seed = 7;
  const random = (max: number) => { seed = (seed * 48271) % 2147483647; return seed % max; };
  for (let run = 0; run < 500; run += 1) {
    const lines = Array.from({ length: 1 + random(8) }, () => line(random(50_000), 1 + random(9000), [0, 500, 1800, 4000][random(4)]));
    const whole = total(priceSale(lines, null, india));
    const value = random(whole + 1);
    const priced = priceSale(lines, { type: 'amount', value }, india);
    expect(total(priced)).toBe(whole - value);
    expect(priced.every((one) => one.totalMinor >= 0 && one.taxMinor % 2 === 0 && one.taxableMinor + one.taxMinor === one.totalMinor)).toBe(true);
  }
});

it('refuses a discount above the amount', () => {
  expect(() => priceSale([line(1000, 1000, 0, { type: 'amount', value: 1001 })], null, india)).toThrow(DiscountTooHigh);
  expect(() => priceSale([line(1000, 1000)], { type: 'amount', value: 1001 }, india)).toThrow(DiscountTooHigh);
});

it('sums the taxes by rate', () => {
  const taxed = (rateBps: number, taxableMinor: number, taxMinor: number, taxName = 'GST') => ({ rateBps, taxableMinor, taxMinor, taxName });
  expect(taxSummary([taxed(1800, 1000, 180), taxed(0, 50, 0), taxed(500, 200, 10), taxed(1800, 100, 18)], true)).toEqual([
    { name: 'CGST', rateBps: 250, taxableMinor: 200, taxMinor: 5 }, { name: 'SGST', rateBps: 250, taxableMinor: 200, taxMinor: 5 },
    { name: 'CGST', rateBps: 900, taxableMinor: 1100, taxMinor: 99 }, { name: 'SGST', rateBps: 900, taxableMinor: 1100, taxMinor: 99 },
  ]);
  expect(taxSummary([taxed(500, 200, 10, 'VAT 5%')], false)).toEqual([{ name: 'VAT 5%', rateBps: 500, taxableMinor: 200, taxMinor: 10 }]);
});

it('knows the financial year', () => {
  expect([financialYear('2027-03-31', 4), financialYear('2027-04-01', 4), financialYear('2099-12-01', 4), financialYear('2026-12-31', 1)]).toEqual(['26-27', '27-28', '99-00', '2026']);
});

it('gives back exactly the line, in however many parts it comes', () => {
  let seed = 11;
  const random = (max: number) => { seed = (seed * 48271) % 2147483647; return seed % max; };
  for (let run = 0; run < 500; run += 1) {
    const rules = { inclusive: random(2) === 0, split: random(2) === 0 };
    const quantityMilli = 1 + random(9000);
    const [sold] = priceSale([line(100 + random(50_000), quantityMilli, [0, 500, 1800][random(3)], { type: 'percent', value: random(9000) })], null, rules);
    if (!sold) throw new Error('no line');
    const costMinor = random(90_000);
    const sums = { amountMinor: 0, discountMinor: 0, taxableMinor: 0, taxMinor: 0, totalMinor: 0, costMinor: 0 };
    for (let before = 0; before < quantityMilli;) {
      const part = Math.min(1 + random(4000), quantityMilli - before);
      const back = returnPart({ ...sold, quantityMilli, costMinor }, before, part, rules);
      for (const field of Object.keys(sums) as (keyof typeof sums)[]) sums[field] += back[field];
      expect(!rules.split || back.taxMinor % 2 === 0).toBe(true);
      before += part;
    }
    expect(sums).toEqual({ ...sold, costMinor });
  }
});

it('pays back exactly the rounded total, in however many parts it comes', () => {
  expect([4549, 4550, 4600, 49].map((amount) => roundTo(amount, 100))).toEqual([4500, 4600, 4600, 0]);
  let seed = 13;
  const random = (max: number) => { seed = (seed * 48271) % 2147483647; return seed % max; };
  for (let run = 0; run < 300; run += 1) {
    const rules = { inclusive: random(2) === 0, split: random(2) === 0 };
    const quantities = Array.from({ length: 1 + random(4) }, () => 1 + random(9000));
    const sold = priceSale(quantities.map((quantityMilli) => line(random(50_000), quantityMilli, [0, 500, 1800][random(3)])), null, rules).map((one, i) => ({ ...one, quantityMilli: quantities[i] ?? 0, costMinor: 0, beforeMilli: 0, backMilli: 0 }));
    const paid = roundTo(total(sold), 100);
    let refunded = 0;
    while (sold.some(({ quantityMilli, beforeMilli }) => beforeMilli < quantityMilli)) {
      for (const one of sold) one.backMilli = Math.min(random(5000), one.quantityMilli - one.beforeMilli);
      const refund = total(sold.map((one) => returnPart(one, one.beforeMilli, one.backMilli, rules))) + returnRounding(sold, 100, rules);
      expect(refund % 100).toBe(0);
      expect(refund).toBeGreaterThanOrEqual(0);
      refunded += refund;
      for (const one of sold) one.beforeMilli += one.backMilli;
    }
    expect(refunded).toBe(paid);
  }
});

it('keeps numbers within the 16 characters of GST', () => {
  expect(numberSeries('C1', '2026-12-25', 4)).toBe('C1/26-27/');
  expect(`${numberSeries('COUNTR', '2026-12-25', 4)}00001`).toHaveLength(16);
  expect(`${numberSeries('COUNTR', '2026-12-25', 4)}R0001`).toHaveLength(16);
});
