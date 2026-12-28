import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsISO8601, IsNumber, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, ValidateIf } from 'class-validator';
import { DaysQueryDto } from '../../common/http/days';
import { Trim } from '../../common/http/validation';
import { RecordReversalView, RegisterOptionView } from '../money-records/money-records.dto';
import { TRANSFER_KINDS, type TransferKind } from './money-transfers.schemas';

const NULLABLE = { nullable: true, type: String } as const;

export class MoneyTransferDto {
  @ApiProperty({ enum: TRANSFER_KINDS }) @IsIn(TRANSFER_KINDS) kind: TransferKind;
  @ApiProperty({ example: '2026-12-28', description: 'With a register it is always today' }) @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'Choose a date' }) @IsISO8601({ strict: true }, { message: 'Choose a date' }) date: string;
  @ApiProperty({ example: 5000 }) @IsNumber({ maxDecimalPlaces: 3 }, { message: 'Enter the amount' }) @Min(0.001, { message: 'Enter the amount' }) @Max(1e9, { message: 'This is too high' }) amount: number;
  @ApiProperty({ ...NULLABLE, description: 'Null: the owner, or the register' }) @ValidateIf((dto: MoneyTransferDto) => dto.fromId !== null) @IsUUID(undefined, { message: 'Choose an account' }) fromId: string | null;
  @ApiProperty({ ...NULLABLE, description: 'Null: the owner, or the register' }) @ValidateIf((dto: MoneyTransferDto) => dto.toId !== null) @IsUUID(undefined, { message: 'Choose an account' }) toId: string | null;
  @ApiProperty({ ...NULLABLE, description: 'An open session: its drawer is the side that has no account. The cash moves at once' }) @ValidateIf((dto: MoneyTransferDto) => dto.sessionId !== null) @IsUUID(undefined, { message: 'Choose a register' }) sessionId: string | null;
  @ApiProperty({ example: 'Deposit slip 4471' }) @Trim() @IsString() @MaxLength(500) note: string;
}
export class MoneyTransferFilterDto extends DaysQueryDto {
  @ApiPropertyOptional({ description: 'Part of the number or description' }) @IsOptional() @Trim() @IsString() @MaxLength(100) search = '';
  @ApiPropertyOptional({ enum: TRANSFER_KINDS }) @IsOptional() @IsIn(TRANSFER_KINDS) kind?: TransferKind;
  @ApiPropertyOptional({ format: 'uuid', description: 'On either side' }) @IsOptional() @IsUUID() accountId?: string;
}
export class MoneyTransferQueryDto extends MoneyTransferFilterDto {
  @ApiPropertyOptional({ default: 1 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100_000) page = 1;
}

export class MoneyTransferView {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty({ example: 'TRF-00012' }) number: string;
  @ApiProperty({ enum: TRANSFER_KINDS }) kind: TransferKind;
  @ApiProperty() date: string;
  @ApiProperty() amount: number;
  @ApiProperty({ description: 'Name of the account. Empty: the owner' }) from: string;
  @ApiProperty({ description: 'Name of the account. Empty: the owner' }) to: string;
  @ApiProperty({ description: 'Empty: without a register' }) register: string;
  @ApiProperty({ enum: ['from', 'to'], nullable: true, type: String }) registerSide: 'from' | 'to' | null;
  @ApiProperty() note: string;
  @ApiProperty() createdBy: string;
  @ApiProperty({ format: 'date-time' }) createdAt: string;
  @ApiProperty({ type: RecordReversalView, nullable: true }) reversal: RecordReversalView | null;
}
export class MoneyTransferPageView {
  @ApiProperty({ type: [MoneyTransferView] }) items: MoneyTransferView[];
  @ApiProperty() total: number;
  @ApiProperty() page: number;
  @ApiProperty() pageSize: number;
  @ApiProperty({ description: 'Put in by the owner. Of all that were found, without the reversed ones' }) ownerIn: number;
  @ApiProperty() ownerOut: number;
}
export class MoneyTransferFileView {
  @ApiProperty({ type: [MoneyTransferView] }) items: MoneyTransferView[];
  @ApiProperty({ description: 'More than the items: only the newest are in the answer' }) total: number;
}
export class MoneyTransferOptionsView {
  @ApiProperty({ type: [RegisterOptionView], description: 'Registers that are open now' }) registers: RegisterOptionView[];
}
