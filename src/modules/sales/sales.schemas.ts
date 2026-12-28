import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { BaseRecord, collection } from '../../database/base.schema';
import { Address } from '../../database/address.schema';

export const PAYMENT_METHODS = ['cash', 'card', 'upi'] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

/** Everything is a copy from the time of the sale. */
@Schema({ _id: false })
class LineAmounts {
  @Prop({ type: String, required: true }) variantId: string;
  @Prop({ type: String, required: true }) productId: string;
  @Prop({ type: String, required: true }) name: string;
  @Prop({ type: String, default: '' }) sku: string;
  @Prop({ type: String, default: '' }) unit: string;
  @Prop({ type: String, default: '' }) hsnCode: string;
  @Prop({ type: Number, required: true }) quantityMilli: number;
  @Prop({ type: Number, required: true }) priceMinor: number;
  @Prop({ type: Number, required: true }) amountMinor: number;
  /** Its own, and its part of the discount on the bill. */
  @Prop({ type: Number, required: true }) discountMinor: number;
  @Prop({ type: Number, required: true }) taxableMinor: number;
  @Prop({ type: String, default: '' }) taxName: string;
  @Prop({ type: Number, required: true }) rateBps: number;
  @Prop({ type: Number, required: true }) taxMinor: number;
  @Prop({ type: Number, required: true }) totalMinor: number;
  /** What the sold goods cost the shop, for the profit. */
  @Prop({ type: Number, required: true }) costMinor: number;
}

@Schema({ _id: false })
export class SaleLine extends LineAmounts {
  /** How much came back since. Only for counting: the rest of a bill never changes. */
  @Prop({ type: Number, default: 0 }) returnedMilli: number;
}

@Schema({ _id: false })
export class SaleSeller {
  @Prop({ type: String, required: true }) name: string;
  @Prop({ type: String, default: '' }) legalName: string;
  @Prop({ type: Address, required: true }) address: Address;
  @Prop({ type: String, default: '' }) phone: string;
  @Prop({ type: String, default: '' }) taxNumber: string;
}

/** Who bought, as it was on that day. */
@Schema({ _id: false })
export class SaleCustomer {
  @Prop({ type: String, required: true }) name: string;
  @Prop({ type: String, default: '' }) phone: string;
  @Prop({ type: String, default: '' }) taxNumber: string;
  @Prop({ type: String, default: '' }) address: string;
}

@Schema({ _id: false })
export class SaleCancellation {
  @Prop({ type: Date, required: true }) at: Date;
  @Prop({ type: String, required: true }) byId: string;
  @Prop({ type: String, default: '' }) byName: string;
  @Prop({ type: String, required: true }) reason: string;
}

/** A bill. Its amounts never change and it is never deleted: a return is a record of its own. */
@Schema(collection('sales'))
export class Sale extends BaseRecord {
  @Prop({ type: String, required: true }) number: string;
  @Prop({ type: String, required: true }) requestKey: string;
  /** What was asked for with that key: another bill may not use it. */
  @Prop({ type: String, required: true }) requestHash: string;
  @Prop({ type: Date, required: true }) soldAt: Date;
  /** Business day, YYYY-MM-DD */
  @Prop({ type: String, required: true }) date: string;
  @Prop({ type: String, required: true }) branchId: string;
  @Prop({ type: String, required: true }) branchName: string;
  @Prop({ type: String, required: true }) registerId: string;
  @Prop({ type: String, required: true }) registerName: string;
  @Prop({ type: String, required: true }) sessionId: string;
  @Prop({ type: String, required: true }) cashierId: string;
  @Prop({ type: String, default: '' }) cashierName: string;
  @Prop({ type: SaleSeller, required: true }) seller: SaleSeller;
  /** Missing: a customer without a name. */
  @Prop({ type: String }) customerId?: string;
  @Prop({ type: SaleCustomer, default: null }) customer: SaleCustomer | null;
  /** The heading on paper, such as "Tax Invoice". */
  @Prop({ type: String, required: true }) title: string;
  @Prop({ type: [SaleLine], required: true }) lines: SaleLine[];
  @Prop({ type: Boolean, required: true }) taxInclusive: boolean;
  @Prop({ type: Boolean, required: true }) taxSplit: boolean;
  @Prop({ type: Number, required: true }) amountMinor: number;
  @Prop({ type: Number, required: true }) discountMinor: number;
  @Prop({ type: Number, required: true }) taxMinor: number;
  /** Added to reach a round total, or less than 0. */
  @Prop({ type: Number, default: 0 }) roundingMinor: number;
  /** The total is a multiple of this: 100 for whole rupees, 1 when it is not rounded. */
  @Prop({ type: Number, default: 1 }) roundToMinor: number;
  @Prop({ type: Number, required: true }) totalMinor: number;
  /** All that the customer gave. */
  @Prop({ type: Number, required: true }) receivedMinor: number;
  @Prop({ type: Number, required: true }) changeMinor: number;
  /** Sum of its returns. */
  @Prop({ type: Number, default: 0 }) refundedMinor: number;
  /** Set: it does not count any more. Its number stays used. */
  @Prop({ type: SaleCancellation, default: null }) cancelled: SaleCancellation | null;
}

@Schema({ _id: false })
export class SaleReturnLine extends LineAmounts {
  /** Back in stock, or damaged. Null: its stock is not counted. */
  @Prop({ type: Boolean, default: null }) restocked: boolean | null;
}

/** A credit note: what came back of one bill. Never changed or deleted. */
@Schema(collection('sale_returns'))
export class SaleReturn extends BaseRecord {
  @Prop({ type: String, required: true }) number: string;
  @Prop({ type: String, required: true }) requestKey: string;
  @Prop({ type: String, required: true }) requestHash: string;
  @Prop({ type: String, required: true }) saleId: string;
  @Prop({ type: String, required: true }) saleNumber: string;
  @Prop({ type: Date, required: true }) returnedAt: Date;
  /** Business day, YYYY-MM-DD */
  @Prop({ type: String, required: true }) date: string;
  @Prop({ type: String, required: true }) branchId: string;
  @Prop({ type: String, required: true }) branchName: string;
  @Prop({ type: String, required: true }) registerId: string;
  @Prop({ type: String, required: true }) registerName: string;
  @Prop({ type: String, required: true }) sessionId: string;
  @Prop({ type: String, required: true }) cashierId: string;
  @Prop({ type: String, default: '' }) cashierName: string;
  @Prop({ type: SaleSeller, required: true }) seller: SaleSeller;
  @Prop({ type: SaleCustomer, default: null }) customer: SaleCustomer | null;
  @Prop({ type: String, required: true }) reason: string;
  @Prop({ type: [SaleReturnLine], required: true }) lines: SaleReturnLine[];
  @Prop({ type: Boolean, required: true }) taxInclusive: boolean;
  @Prop({ type: Boolean, required: true }) taxSplit: boolean;
  @Prop({ type: Number, required: true }) amountMinor: number;
  @Prop({ type: Number, required: true }) discountMinor: number;
  @Prop({ type: Number, required: true }) taxMinor: number;
  @Prop({ type: Number, default: 0 }) roundingMinor: number;
  @Prop({ type: Number, required: true }) totalMinor: number;
}

/** Money for a sale, without the change. Less than 0: paid back for a return. */
@Schema(collection('payments'))
export class Payment extends BaseRecord {
  @Prop({ type: String, required: true }) saleId: string;
  /** Missing: the payment of the bill itself. */
  @Prop({ type: String }) returnId?: string;
  @Prop({ type: String, required: true }) branchId: string;
  @Prop({ type: String, required: true }) sessionId: string;
  @Prop({ type: String, required: true, enum: PAYMENT_METHODS }) method: PaymentMethod;
  @Prop({ type: Number, required: true }) amountMinor: number;
  @Prop({ type: String, default: '' }) reference: string;
  @Prop({ type: Date, required: true }) receivedAt: Date;
  /** Of a cancelled bill: the money was given back. */
  @Prop({ type: Boolean, default: false }) cancelled: boolean;
}

@Schema({ _id: false })
export class HeldDiscount {
  @Prop({ type: String, required: true, enum: ['amount', 'percent'] }) type: 'amount' | 'percent';
  /** As the cashier typed it. */
  @Prop({ type: Number, required: true }) value: number;
}
@Schema({ _id: false })
export class HeldLine {
  @Prop({ type: String, required: true }) variantId: string;
  @Prop({ type: String, required: true }) name: string;
  @Prop({ type: String, default: '' }) sku: string;
  @Prop({ type: String, default: '' }) unit: string;
  @Prop({ type: Number, required: true }) decimals: number;
  @Prop({ type: Number, required: true }) priceMinor: number;
  @Prop({ type: Number, required: true }) quantityMilli: number;
  @Prop({ type: HeldDiscount, default: null }) discount: HeldDiscount | null;
}

/** A bill that waits. It has no number and takes no stock; prices are calculated again when it goes on. */
@Schema(collection('held_bills'))
export class HeldBill extends BaseRecord {
  /** The id that the billing screen gave the bill. */
  @Prop({ type: String, required: true }) requestKey: string;
  @Prop({ type: String, required: true }) branchId: string;
  @Prop({ type: String, default: '' }) name: string;
  @Prop({ type: Date, required: true }) heldAt: Date;
  @Prop({ type: String, default: '' }) registerName: string;
  @Prop({ type: String, default: '' }) cashierName: string;
  @Prop({ type: [HeldLine], required: true }) lines: HeldLine[];
  @Prop({ type: HeldDiscount, default: null }) discount: HeldDiscount | null;
  @Prop({ type: String, default: null }) customerId: string | null;
  /** When it was put on hold. Only to recognise it. */
  @Prop({ type: Number, required: true }) totalMinor: number;
  /** Back on a billing screen. Kept for a day, so that a lost answer can be asked again. */
  @Prop({ type: Date, default: null }) takenAt: Date | null;
  @Prop({ type: String, default: '' }) takenKey: string;
}

const sales = SchemaFactory.createForClass(Sale);
sales.index({ number: 1 }, { unique: true });
sales.index({ requestKey: 1 }, { unique: true });
sales.index({ soldAt: 1 });
sales.index({ branchId: 1, soldAt: 1 });
sales.index({ cashierId: 1, soldAt: 1 });
sales.index({ customerId: 1, soldAt: 1 }, { partialFilterExpression: { customerId: { $exists: true } } });
const returns = SchemaFactory.createForClass(SaleReturn);
returns.index({ number: 1 }, { unique: true });
returns.index({ requestKey: 1 }, { unique: true });
returns.index({ saleId: 1 });
returns.index({ returnedAt: 1 });
const payments = SchemaFactory.createForClass(Payment);
payments.index({ saleId: 1 });
payments.index({ returnId: 1 }, { sparse: true });
payments.index({ receivedAt: 1 });
const held = SchemaFactory.createForClass(HeldBill);
held.index({ requestKey: 1 }, { unique: true });
held.index({ branchId: 1, heldAt: 1 });
held.index({ takenAt: 1 }, { expireAfterSeconds: 86_400 });

export const SALE_MODELS = [{ name: Sale.name, schema: sales }, { name: SaleReturn.name, schema: returns }, { name: Payment.name, schema: payments }, { name: HeldBill.name, schema: held }];
