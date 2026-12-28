import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsISO8601, IsOptional, IsString, Matches, MaxLength } from 'class-validator';

export class StockReportQueryDto {
  @ApiProperty({ example: '2026-12-31', description: 'In the evening of this day' }) @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'Choose a date' }) @IsISO8601({ strict: true }, { message: 'Choose a date' }) date: string;
  @ApiPropertyOptional({ description: 'One store. Without it: all that you may see' }) @IsOptional() @IsString() @MaxLength(50) branchId?: string;
}

class ProfitTotalsView {
  @ApiProperty({ description: 'After discounts and returns, without tax' }) sales: number;
  @ApiProperty({ description: 'What the sold goods cost. Goods that came back damaged stay in it' }) cost: number;
  @ApiProperty({ description: 'Sales minus cost' }) grossProfit: number;
  @ApiProperty({ description: 'Damaged, expired, lost or used in the shop, minus extra stock that was found' }) lostGoods: number;
  @ApiProperty({ description: 'Approved ones, without buying goods and paying GST' }) expenses: number;
  @ApiProperty({ description: 'Approved, not from bills' }) income: number;
  @ApiProperty({ description: 'Gross profit minus lost goods and expenses, plus income' }) result: number;
}
class ProfitDayView {
  @ApiProperty() date: string;
  @ApiProperty() sales: number;
  @ApiProperty() cost: number;
  @ApiProperty() profit: number;
}
class ProfitItemView {
  @ApiProperty({ format: 'uuid' }) variantId: string;
  @ApiProperty({ description: 'As on the newest bill' }) name: string;
  @ApiProperty() sku: string;
  @ApiProperty() sales: number;
  @ApiProperty() cost: number;
  @ApiProperty() profit: number;
}
export class ProfitReportView {
  @ApiProperty({ type: ProfitTotalsView }) totals: ProfitTotalsView;
  @ApiProperty({ type: [ProfitDayView], description: 'Newest first. Days without a bill or return are left out' }) days: ProfitDayView[];
  @ApiProperty({ type: [ProfitItemView], description: 'Most profit first, at most 500' }) items: ProfitItemView[];
  @ApiProperty() total: number;
  @ApiProperty({ description: 'Items that were sold without a cost price. All of their price counts as profit' }) withoutCost: number;
}

class CashierSumView {
  @ApiProperty({ description: 'Without cancelled ones' }) bills: number;
  @ApiProperty({ description: 'With tax' }) sales: number;
  @ApiProperty({ description: 'Paid back by this person, also for bills of others' }) returns: number;
  @ApiProperty({ description: 'Sales minus returns' }) net: number;
  @ApiProperty() discounts: number;
  @ApiProperty() cancelledBills: number;
  @ApiProperty() cancelledAmount: number;
}
class CashierView extends CashierSumView {
  @ApiProperty() id: string;
  @ApiProperty() name: string;
}
class ClosingSumView {
  @ApiProperty() registerId: string;
  @ApiProperty() register: string;
  @ApiProperty() store: string;
  @ApiProperty() closings: number;
  @ApiProperty({ description: 'Too much cash at closings' }) over: number;
  @ApiProperty({ description: 'Cash that was missing at closings' }) short: number;
}
export class CashierReportView {
  @ApiProperty({ type: CashierSumView }) totals: CashierSumView;
  @ApiProperty({ type: [CashierView], description: 'Highest sales first' }) cashiers: CashierView[];
  @ApiProperty({ type: [ClosingSumView], description: 'Registers that were closed on these days' }) registers: ClosingSumView[];
}

class StockPartView {
  @ApiProperty({ description: 'Of the store or category. Empty: without a category' }) name: string;
  @ApiProperty({ description: 'Different items in stock' }) items: number;
  @ApiProperty() value: number;
}
class StockValueItemView {
  @ApiProperty({ format: 'uuid' }) variantId: string;
  @ApiProperty() name: string;
  @ApiProperty() sku: string;
  @ApiProperty() unit: string;
  @ApiProperty() quantity: number;
  @ApiProperty({ description: 'Average of one' }) unitCost: number;
  @ApiProperty() value: number;
}
export class StockReportView {
  @ApiProperty({ description: 'At cost' }) value: number;
  @ApiProperty({ type: [StockPartView] }) stores: StockPartView[];
  @ApiProperty({ type: [StockPartView], description: 'Highest value first' }) categories: StockPartView[];
  @ApiProperty({ type: [StockValueItemView], description: 'Highest value first, at most 500' }) items: StockValueItemView[];
  @ApiProperty({ description: 'Different items in stock' }) total: number;
  @ApiProperty({ description: 'Items in stock without a cost price. They count as 0' }) withoutCost: number;
}
