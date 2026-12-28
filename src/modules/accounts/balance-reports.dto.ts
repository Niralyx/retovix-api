import { ApiProperty } from '@nestjs/swagger';
import { IsISO8601, Matches } from 'class-validator';

export const TRIAL_ROWS = [
  'account', 'stock_start', 'purchases', 'goods_unpaid', 'tax', 'sales', 'returns', 'income', 'expense', 'rounding', 'cash_difference', 'owner_start', 'owner_in', 'owner_out',
] as const;
export type TrialRow = (typeof TRIAL_ROWS)[number];
export const HAS_ROWS = ['account', 'stock', 'tax'] as const;
export const OWES_ROWS = ['account', 'goods_unpaid', 'tax'] as const;

export class BalanceDayDto {
  @ApiProperty({ example: '2026-12-31', description: 'From the start date of the accounts to today' }) @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'Choose a date' }) @IsISO8601({ strict: true }, { message: 'Choose a date' }) date: string;
}

class TrialRowView {
  @ApiProperty({ enum: TRIAL_ROWS }) row: TrialRow;
  @ApiProperty({ description: 'Of an account of money, or of a category of expenses or income' }) name: string;
  @ApiProperty() debit: number;
  @ApiProperty() credit: number;
}
export class TrialBalanceView {
  @ApiProperty() startDate: string;
  @ApiProperty() date: string;
  @ApiProperty({ type: [TrialRowView] }) rows: TrialRowView[];
  @ApiProperty({ description: 'Of debit, and of credit' }) total: number;
  @ApiProperty({ description: 'At cost, in the evening. Not in the rows' }) stock: number;
}

class HasView {
  @ApiProperty({ enum: HAS_ROWS, description: '`tax`: more was paid than collected' }) row: (typeof HAS_ROWS)[number];
  @ApiProperty({ description: 'Of the account' }) name: string;
  @ApiProperty() amount: number;
}
class OwesView {
  @ApiProperty({ enum: OWES_ROWS, description: '`account`: it is below 0. `goods_unpaid`: received as stock, without an expense for it' }) row: (typeof OWES_ROWS)[number];
  @ApiProperty({ description: 'Of the account' }) name: string;
  @ApiProperty() amount: number;
}
class OwnerShareView {
  @ApiProperty({ description: 'Money and stock when the accounts began, also what was added as opening stock or as a new account later' }) start: number;
  @ApiProperty() putIn: number;
  @ApiProperty() tookOut: number;
  @ApiProperty({ description: 'Less than 0: a loss' }) profit: number;
}
class ProfitView {
  @ApiProperty({ description: 'Without tax' }) sales: number;
  @ApiProperty({ description: 'Without tax' }) returns: number;
  @ApiProperty({ description: 'Stock at the start and goods bought, minus the stock now. Damaged and lost goods are in it' }) goodsCost: number;
  @ApiProperty() stockStart: number;
  @ApiProperty({ description: 'Paid for or received, whichever is more' }) purchases: number;
  @ApiProperty() stockNow: number;
  @ApiProperty() income: number;
  @ApiProperty() expenses: number;
  @ApiProperty({ description: 'Rounding of bills, and too much or missing cash at closings' }) differences: number;
}
export class BalanceSheetView {
  @ApiProperty() startDate: string;
  @ApiProperty() date: string;
  @ApiProperty({ type: [HasView] }) has: HasView[];
  @ApiProperty({ description: 'The same as `owesTotal` and `shareTotal` together' }) hasTotal: number;
  @ApiProperty({ type: [OwesView] }) owes: OwesView[];
  @ApiProperty() owesTotal: number;
  @ApiProperty({ type: OwnerShareView }) share: OwnerShareView;
  @ApiProperty() shareTotal: number;
  @ApiProperty({ type: ProfitView, description: 'Since the start date' }) profit: ProfitView;
}
