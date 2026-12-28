import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsBoolean, IsIn, IsInt, IsISO8601, IsNotEmpty, IsNumber, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, ValidateIf } from 'class-validator';
import { DaysQueryDto } from '../../common/http/days';
import { Trim } from '../../common/http/validation';
import { ACCOUNT_KINDS, type AccountKind } from '../accounts/accounts.schemas';
import { RECORD_STATUSES, type RecordStatus } from './money-records.schemas';

const NULLABLE = { nullable: true, type: String } as const;

export class MoneyRecordDto {
  @ApiProperty({ example: 'Shop rent December' }) @Trim() @IsString() @MaxLength(100) @IsNotEmpty({ message: 'Enter the name' }) name: string;
  @ApiProperty({ format: 'uuid' }) @IsUUID(undefined, { message: 'Choose a category' }) categoryId: string;
  @ApiProperty({ example: '2026-12-28', description: 'The day the money moved. With a register it is always today' }) @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'Choose a date' }) @IsISO8601({ strict: true }, { message: 'Choose a date' }) date: string;
  @ApiProperty({ example: 25_000 }) @IsNumber({ maxDecimalPlaces: 3 }, { message: 'Enter the amount' }) @Min(0.001, { message: 'Enter the amount' }) @Max(1e9, { message: 'This is too high' }) amount: number;
  @ApiProperty({ format: 'uuid', description: 'The store it is for. With a register it is the store of the register' }) @IsUUID(undefined, { message: 'Select a store' }) branchId: string;
  @ApiProperty({ ...NULLABLE, description: 'The account that paid or got the money. Null: a register' }) @ValidateIf((dto: MoneyRecordDto) => !dto.sessionId) @IsUUID(undefined, { message: 'Choose an account' }) accountId: string | null;
  @ApiProperty({ ...NULLABLE, description: 'The open session of the register that paid or got the cash. Its drawer changes at once' }) @ValidateIf((dto: MoneyRecordDto) => dto.sessionId !== null) @IsUUID(undefined, { message: 'Choose an account' }) sessionId: string | null;
  @ApiProperty({ example: '' }) @Trim() @IsString() @MaxLength(500) note: string;
}
export class ReverseRecordDto {
  @ApiProperty({ example: 'Entered twice' }) @Trim() @IsString() @MaxLength(200) @IsNotEmpty({ message: 'Write down the reason' }) reason: string;
}
export class MoneyRecordFilterDto extends DaysQueryDto {
  @ApiPropertyOptional({ description: 'Part of the number, name or description' }) @IsOptional() @Trim() @IsString() @MaxLength(100) search = '';
  @ApiPropertyOptional({ format: 'uuid' }) @IsOptional() @IsUUID() categoryId?: string;
  @ApiPropertyOptional({ format: 'uuid' }) @IsOptional() @IsUUID() branchId?: string;
  @ApiPropertyOptional({ enum: RECORD_STATUSES }) @IsOptional() @IsIn(RECORD_STATUSES) status?: RecordStatus;
}
export class MoneyRecordQueryDto extends MoneyRecordFilterDto {
  @ApiPropertyOptional({ default: 1 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100_000) page = 1;
}

export class RecordReversalView {
  @ApiProperty({ format: 'date-time' }) at: string;
  @ApiProperty() by: string;
  @ApiProperty() reason: string;
}
export class MoneyRecordView {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty({ example: 'EXP-00012' }) number: string;
  @ApiProperty() date: string;
  @ApiProperty() name: string;
  @ApiProperty() note: string;
  @ApiProperty() categoryId: string;
  @ApiProperty() category: string;
  @ApiProperty({ description: 'Goods to sell: this is not a cost until they are sold' }) stock: boolean;
  @ApiProperty() amount: number;
  @ApiProperty() branchId: string;
  @ApiProperty() branch: string;
  @ApiProperty() accountId: string;
  @ApiProperty({ example: 'HDFC Bank' }) account: string;
  @ApiProperty(NULLABLE) sessionId: string | null;
  @ApiProperty({ description: 'Empty: without a register' }) register: string;
  @ApiProperty({ enum: RECORD_STATUSES }) status: RecordStatus;
  @ApiProperty() createdBy: string;
  @ApiProperty({ format: 'date-time' }) createdAt: string;
  @ApiProperty() approvedBy: string;
  @ApiProperty(NULLABLE) approvedAt: string | null;
  @ApiProperty({ type: RecordReversalView, nullable: true }) reversal: RecordReversalView | null;
}
export class MoneyRecordPageView {
  @ApiProperty({ type: [MoneyRecordView] }) items: MoneyRecordView[];
  @ApiProperty() total: number;
  @ApiProperty() page: number;
  @ApiProperty() pageSize: number;
  @ApiProperty({ description: 'Of all that were found, not only this page' }) approvedAmount: number;
  @ApiProperty() pendingAmount: number;
}
export class MoneyRecordFileView {
  @ApiProperty({ type: [MoneyRecordView] }) items: MoneyRecordView[];
  @ApiProperty({ description: 'More than the items: only the newest are in the answer' }) total: number;
}

export class MoneyCategoryDto {
  @ApiProperty({ example: 'Rent' }) @Trim() @IsString() @MaxLength(60) @IsNotEmpty({ message: 'Enter the name' }) name: string;
  @ApiProperty({ example: 'Shop and godown' }) @Trim() @IsString() @MaxLength(200) description: string;
  @ApiProperty({ description: 'False: it cannot be chosen any more' }) @IsBoolean() active: boolean;
}
export class MoneyCategoryView extends MoneyCategoryDto {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty({ description: 'Goods to sell. It cannot be changed or deleted' }) stock: boolean;
  @ApiProperty({ description: 'GST of bills that is paid. It cannot be changed or deleted' }) tax: boolean;
  @ApiProperty({ description: 'How many use it' }) records: number;
}
export class MoneyCategoriesView {
  @ApiProperty({ type: [MoneyCategoryView] }) categories: MoneyCategoryView[];
}

class NamedView {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty() name: string;
}
export class CategoryOptionView extends NamedView {
  @ApiProperty() stock: boolean;
  @ApiProperty({ description: 'GST of bills that is paid: this is not a cost' }) tax: boolean;
  @ApiProperty() active: boolean;
}
export class AccountOptionView extends NamedView {
  @ApiProperty({ enum: ACCOUNT_KINDS }) kind: AccountKind;
  @ApiProperty() last4: string;
  @ApiProperty({ description: 'It cannot be used before this day' }) openedOn: string;
}
export class RegisterOptionView {
  @ApiProperty({ format: 'uuid' }) sessionId: string;
  @ApiProperty() name: string;
  @ApiProperty() branchId: string;
  @ApiProperty() branch: string;
}
/** Balances are not here: people who enter expenses or income may not see them. */
export class MoneyRecordOptionsView {
  @ApiProperty({ description: 'False: the accounts must be set up first' }) ready: boolean;
  @ApiProperty() today: string;
  @ApiProperty({ type: [NamedView] }) stores: NamedView[];
  @ApiProperty({ type: [CategoryOptionView] }) categories: CategoryOptionView[];
  @ApiProperty({ type: [AccountOptionView] }) accounts: AccountOptionView[];
  @ApiProperty({ type: [RegisterOptionView], description: 'Registers that are open now' }) registers: RegisterOptionView[];
}
