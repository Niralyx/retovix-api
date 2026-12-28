import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsIn, IsInt, IsNotEmpty, IsNumber, IsOptional, IsString, IsUUID, Max, MaxLength, Min, ValidateIf, ValidateNested } from 'class-validator';
import { DaysQueryDto } from '../../common/http/days';
import { Trim } from '../../common/http/validation';
import { PAYMENT_METHODS, type PaymentMethod } from './sales.schemas';

const NULLABLE = { type: Number, nullable: true } as const;
const money = { maxDecimalPlaces: 3 };

export class PosItemsQueryDto {
  @ApiProperty({ format: 'uuid', description: 'The open register, for the stock of its store' }) @IsUUID() sessionId: string;
  @ApiPropertyOptional({ description: 'Name, SKU or barcode' }) @IsOptional() @Trim() @IsString() @MaxLength(100) search = '';
  @ApiPropertyOptional({ format: 'uuid' }) @IsOptional() @IsUUID() categoryId?: string;
  @ApiPropertyOptional({ enum: ['true'], description: 'Only what this store sold most often in the last 30 days, best first. Search and category do not count then' }) @IsOptional() @IsIn(['true']) popular?: 'true';
  @ApiPropertyOptional({ default: 1 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100_000) page = 1;
}
export class PosScanQueryDto {
  @ApiProperty({ format: 'uuid' }) @IsUUID() sessionId: string;
  @ApiProperty({ example: '8901234567890', description: 'The whole barcode or SKU' }) @Trim() @IsString() @MaxLength(100) code: string;
}

export class DiscountDto {
  @ApiProperty({ enum: ['amount', 'percent'] }) @IsIn(['amount', 'percent']) type: 'amount' | 'percent';
  @ApiProperty({ example: 10 }) @IsNumber(money, { message: 'Enter the discount' }) @Min(0, { message: 'Enter the discount' }) @Max(1e9) value: number;
}
export class SaleLineDto {
  @ApiProperty({ format: 'uuid' }) @IsUUID() variantId: string;
  @ApiProperty({ example: 2 }) @IsNumber(money, { message: 'Enter the quantity' }) @Min(0.001, { message: 'Enter the quantity' }) @Max(1e6) quantity: number;
  @ApiProperty({ type: DiscountDto, nullable: true }) @ValidateIf(({ discount }: SaleLineDto) => discount !== null) @ValidateNested() @Type(() => DiscountDto) discount: DiscountDto | null;
}
export class QuoteDto {
  @ApiProperty({ format: 'uuid' }) @IsUUID() sessionId: string;
  @ApiProperty({ type: [SaleLineDto] }) @IsArray() @ArrayMinSize(1, { message: 'Add an item' }) @ArrayMaxSize(200, { message: 'A bill can have 200 lines' }) @ValidateNested({ each: true }) @Type(() => SaleLineDto) lines: SaleLineDto[];
  @ApiProperty({ type: DiscountDto, nullable: true, description: 'On the whole bill, after the discounts of the lines' }) @ValidateIf(({ discount }: QuoteDto) => discount !== null) @ValidateNested() @Type(() => DiscountDto) discount: DiscountDto | null;
}
export class PaymentDto {
  @ApiProperty({ enum: PAYMENT_METHODS }) @IsIn(PAYMENT_METHODS) method: PaymentMethod;
  @ApiProperty({ example: 500, description: 'Cash: what the customer gave, before the change' }) @IsNumber(money, { message: 'Enter the amount' }) @Min(0.001, { message: 'Enter the amount' }) @Max(1e9) amount: number;
  @ApiProperty({ description: 'Such as the UPI reference' }) @Trim() @IsString() @MaxLength(50) reference: string;
}
export class CheckoutDto extends QuoteDto {
  @ApiProperty({ type: [PaymentDto], description: 'One for each method. Empty only when there is nothing to pay' }) @IsArray() @ArrayMaxSize(PAYMENT_METHODS.length) @ValidateNested({ each: true }) @Type(() => PaymentDto) payments: PaymentDto[];
  @ApiPropertyOptional({ type: String, format: 'uuid', nullable: true, description: 'Null: a customer without a name' }) @IsOptional() @IsUUID() customerId?: string | null;
  @ApiProperty({ example: 251, description: 'The total that the cashier saw' }) @IsNumber(money) @Min(0) expectedTotal: number;
}
export class HoldDto extends QuoteDto {
  @ApiPropertyOptional({ type: String, format: 'uuid', nullable: true, description: 'Null: a customer without a name' }) @IsOptional() @IsUUID() customerId?: string | null;
  @ApiProperty({ example: 'Blue shirt', description: 'To find it again. May be empty' }) @Trim() @IsString() @MaxLength(60) name: string;
}
export class HeldQueryDto {
  @ApiProperty({ format: 'uuid', description: 'The open register: bills wait for its store' }) @IsUUID() sessionId: string;
}
export class CancelSaleDto {
  @ApiProperty({ example: 'Billed twice' }) @Trim() @IsString() @MaxLength(200) @IsNotEmpty({ message: 'Write down the reason' }) reason: string;
}
export class BillingSettingsDto {
  @ApiProperty({ description: 'Round the total to a whole rupee, dollar and so on' }) @IsBoolean() roundTotal: boolean;
  @ApiPropertyOptional({ ...NULLABLE, example: 10, description: 'The most that a cashier may give, in percent. Null: no limit. Left out: stays as it is' })
  @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }, { message: 'Enter 0 to 100 percent' }) @Min(0, { message: 'Enter 0 to 100 percent' }) @Max(100, { message: 'Enter 0 to 100 percent' }) discountLimit?: number | null;
  @ApiPropertyOptional({ enum: [58, 80], description: 'Width of the receipt paper in millimetres. Left out: stays as it is' }) @IsOptional() @IsIn([58, 80], { message: 'Select the paper' }) paper?: number;
  @ApiPropertyOptional({ example: 'No exchange without this bill.', description: 'Below the bill. Empty: nothing. Left out: stays as it is' }) @IsOptional() @Trim() @IsString() @MaxLength(120) lastLine?: string;
}
export class SalesQueryDto extends DaysQueryDto {
  @ApiPropertyOptional({ format: 'uuid', description: 'Only the bills of this customer' }) @IsOptional() @IsUUID() customerId?: string;
  @ApiPropertyOptional({ format: 'uuid', description: 'One store. Without it: all that you may see' }) @IsOptional() @IsUUID(undefined, { message: 'Select a store' }) branchId?: string;
  @ApiPropertyOptional({ format: 'uuid', description: 'Who made the bill or return' }) @IsOptional() @IsUUID() cashierId?: string;
  @ApiPropertyOptional({ enum: PAYMENT_METHODS, description: 'Paid with it, also as a part. Returns: paid back with it' }) @IsOptional() @IsIn(PAYMENT_METHODS) method?: PaymentMethod;
  @ApiPropertyOptional({ description: 'Part of the bill number, or of the name or phone number of the customer' }) @IsOptional() @Trim() @IsString() @MaxLength(30) search = '';
  @ApiPropertyOptional({ default: 1 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100_000) page = 1;
}

class FilterChoiceView {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty() name: string;
}
export class SaleFiltersView {
  @ApiProperty({ type: [FilterChoiceView], description: 'That you may see, also closed ones' }) stores: FilterChoiceView[];
  @ApiProperty({ type: [FilterChoiceView], description: 'Everyone who made a bill or return there, also who left' }) cashiers: FilterChoiceView[];
  @ApiProperty({ example: '2026-12-25', description: 'In the timezone of the business' }) today: string;
}

export class ReturnLineDto {
  @ApiProperty({ format: 'uuid' }) @IsUUID() variantId: string;
  @ApiProperty({ example: 1 }) @IsNumber(money, { message: 'Enter the quantity' }) @Min(0.001, { message: 'Enter the quantity' }) @Max(1e6) quantity: number;
  @ApiProperty({ description: 'False: damaged, so it does not go back into the stock' }) @IsBoolean() restock: boolean;
}
export class ReturnQuoteDto {
  @ApiProperty({ type: [ReturnLineDto] }) @IsArray() @ArrayMinSize(1, { message: 'Choose what comes back' }) @ArrayMaxSize(200) @ValidateNested({ each: true }) @Type(() => ReturnLineDto) lines: ReturnLineDto[];
}
export class ReturnDto extends ReturnQuoteDto {
  @ApiProperty({ format: 'uuid', description: 'The open register that pays the money back' }) @IsUUID(undefined, { message: 'Select an open register' }) sessionId: string;
  @ApiProperty({ example: 'Wrong size' }) @Trim() @IsString() @MaxLength(200) @IsNotEmpty({ message: 'Write down the reason' }) reason: string;
  @ApiProperty({ enum: PAYMENT_METHODS }) @IsIn(PAYMENT_METHODS) method: PaymentMethod;
  @ApiProperty() @Trim() @IsString() @MaxLength(50) reference: string;
  @ApiProperty({ example: 45.5, description: 'The refund that the cashier saw' }) @IsNumber(money) @Min(0) expectedTotal: number;
}

export class PosItemView {
  @ApiProperty({ format: 'uuid' }) variantId: string;
  @ApiProperty() name: string;
  @ApiProperty() sku: string;
  @ApiProperty() unit: string;
  @ApiProperty({ description: 'Digits after the point that its quantity may have' }) decimals: number;
  @ApiProperty(NULLABLE) price: number | null;
  @ApiProperty({ ...NULLABLE, description: 'Null: its stock is not counted' }) onHand: number | null;
  @ApiProperty({ type: String, nullable: true }) thumbnail: string | null;
  @ApiProperty({ format: 'uuid', description: 'Variants with the same one are sizes, colours and so on of one item' }) productId: string;
  @ApiProperty({ example: 'Shirt' }) productName: string;
  @ApiProperty({ example: 'M / Red', description: 'Empty for an item without variants' }) option: string;
  @ApiProperty({ description: 'Empty without one' }) categoryId: string;
  @ApiProperty({ description: 'At or below its reorder point; without one, 5 or less' }) low: boolean;
}
export class PosItemPageView {
  @ApiProperty({ type: [PosItemView] }) items: PosItemView[];
  @ApiProperty({ description: 'Items; one with variants counts once' }) total: number;
  @ApiProperty() page: number;
  @ApiProperty() pageSize: number;
}
export class PosCategoryView {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty() name: string;
  @ApiProperty({ description: 'Counts up from 0 in the order they were added, so a new category does not change the colours of the others' }) color: number;
}
export class PosView {
  @ApiProperty({ format: 'uuid' }) sessionId: string;
  @ApiProperty() register: string;
  @ApiProperty() branch: string;
  @ApiProperty({ type: [PosCategoryView] }) categories: PosCategoryView[];
  @ApiProperty({ description: 'There are sales to know the popular items from' }) popular: boolean;
  @ApiProperty({ enum: ['charged', 'no_gstin', 'composition'], description: 'Why a shop in India charges no GST' }) tax: string;
  @ApiProperty({ ...NULLABLE, description: 'The most discount that this person may give, in percent. Null: no limit' }) discountLimit: number | null;
}

export class TaxSummaryView {
  @ApiProperty({ example: 'CGST' }) name: string;
  @ApiProperty({ example: 2.5 }) ratePercent: number;
  @ApiProperty() taxable: number;
  @ApiProperty() amount: number;
}
export class QuoteLineView {
  @ApiProperty({ format: 'uuid' }) variantId: string;
  @ApiProperty() price: number;
  @ApiProperty({ description: 'Price × quantity' }) amount: number;
  @ApiProperty({ description: 'With its part of the discount on the bill' }) discount: number;
  @ApiProperty({ description: 'After its own discount, before the one on the bill: what the line shows' }) net: number;
  @ApiProperty(NULLABLE) onHand: number | null;
}
export class TotalsView {
  @ApiProperty() subtotal: number;
  @ApiProperty() discount: number;
  @ApiProperty() taxInclusive: boolean;
  @ApiProperty({ type: [TaxSummaryView] }) taxes: TaxSummaryView[];
  @ApiProperty() tax: number;
  @ApiProperty({ example: 0.5, description: 'Added to reach a round total, or less than 0. Taxes are not changed by it' }) rounding: number;
  @ApiProperty() total: number;
}
export class QuoteView extends TotalsView {
  @ApiProperty({ type: [QuoteLineView] }) lines: QuoteLineView[];
}

export class SaleCustomerView {
  @ApiProperty() name: string;
  @ApiProperty() phone: string;
  @ApiProperty() taxNumber: string;
  @ApiProperty() address: string;
}
export class HeldCustomerView {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty() name: string;
  @ApiProperty() phone: string;
}
export class HeldRowView {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty() name: string;
  @ApiProperty() heldAt: string;
  @ApiProperty() register: string;
  @ApiProperty() cashier: string;
  @ApiProperty() itemsCount: number;
  @ApiProperty({ description: 'At the prices of that moment' }) total: number;
}
export class HeldListView {
  @ApiProperty({ type: [HeldRowView] }) items: HeldRowView[];
}
export class HeldLineView {
  @ApiProperty({ format: 'uuid' }) variantId: string;
  @ApiProperty() name: string;
  @ApiProperty() sku: string;
  @ApiProperty() unit: string;
  @ApiProperty() decimals: number;
  @ApiProperty() price: number;
  @ApiProperty() quantity: number;
  @ApiProperty({ type: DiscountDto, nullable: true }) discount: DiscountDto | null;
}
export class HeldBillView {
  @ApiProperty({ type: [HeldLineView] }) lines: HeldLineView[];
  @ApiProperty({ type: DiscountDto, nullable: true }) discount: DiscountDto | null;
  @ApiProperty({ type: HeldCustomerView, nullable: true, description: 'Null also when it was deleted since' }) customer: HeldCustomerView | null;
}

export class SaleRowView {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty({ example: 'C1/26-27/00042' }) number: string;
  @ApiProperty() soldAt: string;
  @ApiProperty() branch: string;
  @ApiProperty() register: string;
  @ApiProperty() cashier: string;
  @ApiProperty({ description: 'Empty without one' }) customer: string;
  @ApiProperty() itemsCount: number;
  @ApiProperty({ enum: PAYMENT_METHODS, isArray: true }) methods: PaymentMethod[];
  @ApiProperty() total: number;
  @ApiProperty({ description: 'Paid back for returns' }) refunded: number;
  @ApiProperty() cancelled: boolean;
}
export class SalePageView {
  @ApiProperty({ type: [SaleRowView] }) items: SaleRowView[];
  @ApiProperty() total: number;
  @ApiProperty() page: number;
  @ApiProperty() pageSize: number;
}
export class SoldLineView {
  @ApiProperty() name: string;
  @ApiProperty() sku: string;
  @ApiProperty() unit: string;
  @ApiProperty() hsnCode: string;
  @ApiProperty() quantity: number;
  @ApiProperty() price: number;
  @ApiProperty() amount: number;
  @ApiProperty() discount: number;
  @ApiProperty() taxRatePercent: number;
}
export class BillLineView extends SoldLineView {
  @ApiProperty({ format: 'uuid' }) variantId: string;
  @ApiProperty({ description: 'Digits after the point that its quantity may have' }) decimals: number;
  @ApiProperty({ description: 'How much came back already' }) returned: number;
  @ApiProperty({ description: 'False: the shop does not take this item back' }) returnable: boolean;
  @ApiProperty({ description: 'It can go back into the stock' }) counted: boolean;
}
export class ReturnedLineView extends SoldLineView {
  @ApiProperty({ type: Boolean, nullable: true, description: 'Back in stock, or damaged. Null: its stock is not counted' }) restocked: boolean | null;
}
export class SellerView {
  @ApiProperty() name: string;
  @ApiProperty() legalName: string;
  @ApiProperty({ type: [String] }) address: string[];
  @ApiProperty() phone: string;
  @ApiProperty() taxNumber: string;
}
export class PaymentView {
  @ApiProperty({ enum: PAYMENT_METHODS }) method: PaymentMethod;
  @ApiProperty() amount: number;
  @ApiProperty() reference: string;
}
export class SaleReturnRefView {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty() number: string;
  @ApiProperty() returnedAt: string;
  @ApiProperty() total: number;
}
export class SaleCancelledView {
  @ApiProperty() at: string;
  @ApiProperty() by: string;
  @ApiProperty() reason: string;
}
export class SaleView extends TotalsView {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty() number: string;
  @ApiProperty({ example: 'Tax Invoice' }) title: string;
  @ApiProperty() soldAt: string;
  @ApiProperty() branch: string;
  @ApiProperty() register: string;
  @ApiProperty() cashier: string;
  @ApiProperty({ type: SellerView }) seller: SellerView;
  @ApiProperty({ type: SaleCustomerView, nullable: true, description: 'As it was on that day' }) customer: SaleCustomerView | null;
  @ApiProperty({ type: [BillLineView] }) lines: BillLineView[];
  @ApiProperty({ type: [PaymentView] }) payments: PaymentView[];
  @ApiProperty() received: number;
  @ApiProperty() change: number;
  @ApiProperty({ type: [SaleReturnRefView] }) returns: SaleReturnRefView[];
  @ApiProperty({ type: SaleCancelledView, nullable: true }) cancelled: SaleCancelledView | null;
  @ApiProperty({ description: 'Of today, its register is still open, and nothing came back' }) cancellable: boolean;
}

export class ReturnRowView {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty({ example: 'C1/26-27/R0001' }) number: string;
  @ApiProperty({ format: 'uuid' }) saleId: string;
  @ApiProperty() saleNumber: string;
  @ApiProperty() returnedAt: string;
  @ApiProperty() reason: string;
  @ApiProperty() cashier: string;
  @ApiProperty({ enum: PAYMENT_METHODS, nullable: true }) method: PaymentMethod | null;
  @ApiProperty() total: number;
}
export class ReturnPageView {
  @ApiProperty({ type: [ReturnRowView] }) items: ReturnRowView[];
  @ApiProperty() total: number;
  @ApiProperty() page: number;
  @ApiProperty() pageSize: number;
}
export class ReturnView extends TotalsView {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty() number: string;
  @ApiProperty({ example: 'Credit Note' }) title: string;
  @ApiProperty({ format: 'uuid' }) saleId: string;
  @ApiProperty() saleNumber: string;
  @ApiProperty() returnedAt: string;
  @ApiProperty() branch: string;
  @ApiProperty() register: string;
  @ApiProperty() cashier: string;
  @ApiProperty({ type: SellerView, description: 'As on the bill' }) seller: SellerView;
  @ApiProperty({ type: SaleCustomerView, nullable: true, description: 'As on the bill' }) customer: SaleCustomerView | null;
  @ApiProperty() reason: string;
  @ApiProperty({ type: [ReturnedLineView] }) lines: ReturnedLineView[];
  @ApiProperty({ type: PaymentView, nullable: true }) refund: PaymentView | null;
}
