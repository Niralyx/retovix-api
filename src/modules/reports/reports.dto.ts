import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsISO8601, IsOptional, IsString, Matches, MaxLength } from 'class-validator';
import { PAYMENT_METHODS, type PaymentMethod } from '../sales/sales.schemas';

const Day = (example: string, description: string) => (target: object, key: string) => {
  ApiProperty({ example, description })(target, key);
  Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'Choose a date' })(target, key);
  IsISO8601({ strict: true }, { message: 'Choose a date' })(target, key);
};

export class ReportQueryDto {
  @Day('2026-12-01', 'First business day') from: string;
  @Day('2026-12-31', 'Last business day. At most 366 days in all') to: string;
  @ApiPropertyOptional({ description: 'One store. Without it: all that you may see' }) @IsOptional() @IsString() @MaxLength(50) branchId?: string;
}
export class ItemReportQueryDto extends ReportQueryDto {
  @ApiPropertyOptional({ enum: ['amount', 'quantity'], default: 'amount' }) @IsOptional() @IsIn(['amount', 'quantity']) sort: 'amount' | 'quantity' = 'amount';
}

class ReportStoreView {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty() name: string;
}
export class ReportOptionsView {
  @ApiProperty({ type: [ReportStoreView], description: 'That you may see, also closed ones' }) stores: ReportStoreView[];
  @ApiProperty({ example: '2026-12-25', description: 'In the timezone of the business' }) today: string;
}

class SalesSumView {
  @ApiProperty({ description: 'Without cancelled ones' }) bills: number;
  @ApiProperty({ description: 'Total of these bills, with tax' }) sales: number;
  @ApiProperty({ description: 'Paid back for goods that came back on these days, also of older bills' }) returns: number;
  @ApiProperty({ description: 'Sales minus returns, with tax' }) net: number;
  @ApiProperty({ description: 'Tax in `net`' }) tax: number;
}
class DaySalesView extends SalesSumView {
  @ApiProperty({ example: '2026-12-25' }) date: string;
}
class MethodSumView {
  @ApiProperty({ enum: PAYMENT_METHODS }) method: PaymentMethod;
  @ApiProperty({ description: 'For bills, without the change' }) received: number;
  @ApiProperty({ description: 'For returns' }) refunded: number;
  @ApiProperty() net: number;
}
export class SalesReportView {
  @ApiProperty({ type: SalesSumView }) totals: SalesSumView;
  @ApiProperty({ type: [DaySalesView], description: 'Newest first. Days without a bill or return are left out' }) days: DaySalesView[];
  @ApiProperty({ type: [MethodSumView], description: 'Together they are `net` of the totals' }) payments: MethodSumView[];
}

class ItemSalesView {
  @ApiProperty({ format: 'uuid' }) variantId: string;
  @ApiProperty({ description: 'As on the newest bill' }) name: string;
  @ApiProperty() sku: string;
  @ApiProperty() unit: string;
  @ApiProperty({ description: 'Sold minus returned. Less than 0 when more came back than was sold on these days' }) quantity: number;
  @ApiProperty({ description: 'With tax, after discounts and returns' }) amount: number;
}
export class ItemReportView {
  @ApiProperty({ type: [ItemSalesView], description: 'At most 500' }) items: ItemSalesView[];
  @ApiProperty({ description: 'How many items were sold or came back' }) total: number;
}

class TaxSumView {
  @ApiProperty({ description: 'Without tax, after discounts and returns' }) taxable: number;
  @ApiProperty({ description: 'India: half of the tax. Else 0' }) cgst: number;
  @ApiProperty() sgst: number;
  @ApiProperty() tax: number;
}
class RateSumView extends TaxSumView {
  @ApiProperty({ description: 'Empty for GST and for sales without tax' }) name: string;
  @ApiProperty() ratePercent: number;
}
class HsnSumView extends TaxSumView {
  @ApiProperty({ description: 'Empty: the item has none' }) hsnCode: string;
  @ApiProperty() unit: string;
  @ApiProperty() ratePercent: number;
  @ApiProperty() quantity: number;
}
export class TaxReportView {
  @ApiProperty({ type: TaxSumView }) totals: TaxSumView;
  @ApiProperty({ description: 'Added by rounding the bills, or less than 0. Taxable + tax + this = `net` of the sales report' }) rounding: number;
  @ApiProperty({ type: [RateSumView] }) rates: RateSumView[];
  @ApiProperty({ type: [HsnSumView] }) hsn: HsnSumView[];
}
