import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, IsISO8601, IsOptional, Matches, Max, Min } from 'class-validator';
import { PAYMENT_METHODS, type PaymentMethod } from '../sales/sales.schemas';
import { ACCOUNT_KINDS, type AccountKind } from './accounts.schemas';

export const STATEMENT_SOURCES = ['bills', 'returns', 'closings', 'expenses', 'income', 'transfers'] as const;
export type StatementSource = (typeof STATEMENT_SOURCES)[number];
/** In the order of the report. */
export const FLOW_GROUPS = ['sales', 'refunds', 'income', 'expenses', 'owner', 'cash_difference', 'new_accounts'] as const;
export type FlowGroup = (typeof FLOW_GROUPS)[number];

export class AccountDaysDto {
  @ApiProperty({ example: '2026-12-01' }) @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'Choose a date' }) @IsISO8601({ strict: true }, { message: 'Choose a date' }) from: string;
  @ApiProperty({ example: '2026-12-31', description: 'At most 366 days in all' }) @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'Choose a date' }) @IsISO8601({ strict: true }, { message: 'Choose a date' }) to: string;
}
export class StatementQueryDto extends AccountDaysDto {
  @ApiPropertyOptional({ description: 'Without it: all lines, for a file' }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100_000) page?: number;
}

class NamedAccountView {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty() name: string;
  @ApiProperty({ enum: ACCOUNT_KINDS }) kind: AccountKind;
  @ApiProperty() last4: string;
}
class StatementLineView {
  @ApiProperty() date: string;
  @ApiProperty({ enum: STATEMENT_SOURCES, description: 'Bills, returns and closings are the sum of a day' }) source: StatementSource;
  @ApiProperty({ enum: PAYMENT_METHODS, nullable: true, type: String, description: 'Of bills and returns' }) method: PaymentMethod | null;
  @ApiProperty({ nullable: true, type: String, description: 'The expense, income or transfer' }) recordId: string | null;
  @ApiProperty({ description: 'Of the expense, income or transfer' }) number: string;
  @ApiProperty({ description: 'Name of the expense or income, description of the transfer' }) text: string;
  @ApiProperty({ description: 'The other account of a transfer. Empty: the owner' }) other: string;
  @ApiProperty({ description: 'It was a mistake, and this line takes it back' }) isBack: boolean;
  @ApiProperty() moneyIn: number;
  @ApiProperty() moneyOut: number;
  @ApiProperty({ description: 'After this line' }) balance: number;
}
export class StatementView {
  @ApiProperty({ type: NamedAccountView }) account: NamedAccountView;
  @ApiProperty({ description: 'Later than asked for when the account began later' }) from: string;
  @ApiProperty() to: string;
  @ApiProperty({ description: 'In the morning of `from`' }) opening: number;
  @ApiProperty() moneyIn: number;
  @ApiProperty() moneyOut: number;
  @ApiProperty({ description: 'In the evening of `to`' }) closing: number;
  @ApiProperty({ type: [StatementLineView], description: 'Oldest first' }) items: StatementLineView[];
  @ApiProperty() total: number;
  @ApiProperty() page: number;
  @ApiProperty() pageSize: number;
}

class FlowLineView {
  @ApiProperty({ enum: FLOW_GROUPS }) group: FlowGroup;
  @ApiProperty({ enum: PAYMENT_METHODS, nullable: true, type: String, description: 'Of sales and refunds' }) method: PaymentMethod | null;
  @ApiProperty({ description: 'Category of an expense or income' }) name: string;
  @ApiProperty({ description: 'Less than 0 when more was reversed than added on these days' }) amount: number;
}
class FlowAccountView extends NamedAccountView {
  @ApiProperty() opening: number;
  @ApiProperty() moneyIn: number;
  @ApiProperty() moneyOut: number;
  @ApiProperty({ description: 'To and from other accounts. All accounts together: 0' }) moved: number;
  @ApiProperty() closing: number;
}
class FlowDayView {
  @ApiProperty() date: string;
  @ApiProperty() moneyIn: number;
  @ApiProperty() moneyOut: number;
  @ApiProperty({ description: 'Of all accounts, in the evening' }) closing: number;
}
export class CashFlowView {
  @ApiProperty({ description: 'Later than asked for when the accounts began later' }) from: string;
  @ApiProperty() to: string;
  @ApiProperty() opening: number;
  @ApiProperty() moneyIn: number;
  @ApiProperty() moneyOut: number;
  @ApiProperty() closing: number;
  @ApiProperty({ type: [FlowLineView] }) comesFrom: FlowLineView[];
  @ApiProperty({ type: [FlowLineView] }) goesTo: FlowLineView[];
  @ApiProperty({ type: [FlowAccountView] }) accounts: FlowAccountView[];
  @ApiProperty({ type: [FlowDayView], description: 'Newest first, without days on which nothing happened' }) days: FlowDayView[];
}
