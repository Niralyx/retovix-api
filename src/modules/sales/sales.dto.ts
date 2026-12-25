import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsIn, IsInt, IsNumber, IsOptional, IsString, IsUUID, Max, MaxLength, Min, ValidateIf, ValidateNested } from 'class-validator';
import { Trim } from '../../common/http/validation';
import { PAYMENT_METHODS, type PaymentMethod } from './sales.schemas';

const NULLABLE = { type: Number, nullable: true } as const;
const money = { maxDecimalPlaces: 3 };

export class PosItemsQueryDto {
  @ApiProperty({ format: 'uuid', description: 'The open register, for the stock of its store' }) @IsUUID() sessionId: string;
  @ApiPropertyOptional({ description: 'Name, SKU or barcode' }) @IsOptional() @Trim() @IsString() @MaxLength(100) search = '';
  @ApiPropertyOptional({ format: 'uuid' }) @IsOptional() @IsUUID() categoryId?: string;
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
  @ApiProperty({ example: 251, description: 'The total that the cashier saw' }) @IsNumber(money) @Min(0) expectedTotal: number;
}
export class SalesQueryDto {
  @ApiPropertyOptional({ description: 'Part of the bill number' }) @IsOptional() @Trim() @IsString() @MaxLength(30) search = '';
  @ApiPropertyOptional({ default: 1 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100_000) page = 1;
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
}
export class PosView {
  @ApiProperty({ format: 'uuid' }) sessionId: string;
  @ApiProperty() register: string;
  @ApiProperty() branch: string;
  @ApiProperty({ type: [PosCategoryView] }) categories: PosCategoryView[];
  @ApiProperty({ enum: ['charged', 'no_gstin', 'composition'], description: 'Why a shop in India charges no GST' }) tax: string;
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
class TotalsView {
  @ApiProperty() subtotal: number;
  @ApiProperty() discount: number;
  @ApiProperty() taxInclusive: boolean;
  @ApiProperty({ type: [TaxSummaryView] }) taxes: TaxSummaryView[];
  @ApiProperty() tax: number;
  @ApiProperty() total: number;
}
export class QuoteView extends TotalsView {
  @ApiProperty({ type: [QuoteLineView] }) lines: QuoteLineView[];
}

export class SaleRowView {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty({ example: 'C1/26-27/00042' }) number: string;
  @ApiProperty() soldAt: string;
  @ApiProperty() branch: string;
  @ApiProperty() register: string;
  @ApiProperty() cashier: string;
  @ApiProperty() itemsCount: number;
  @ApiProperty({ enum: PAYMENT_METHODS, isArray: true }) methods: PaymentMethod[];
  @ApiProperty() total: number;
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
export class SaleView extends TotalsView {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty() number: string;
  @ApiProperty({ example: 'Tax Invoice' }) title: string;
  @ApiProperty() soldAt: string;
  @ApiProperty() branch: string;
  @ApiProperty() register: string;
  @ApiProperty() cashier: string;
  @ApiProperty({ type: SellerView }) seller: SellerView;
  @ApiProperty({ type: [SoldLineView] }) lines: SoldLineView[];
  @ApiProperty({ type: [PaymentView] }) payments: PaymentView[];
  @ApiProperty() received: number;
  @ApiProperty() change: number;
}
