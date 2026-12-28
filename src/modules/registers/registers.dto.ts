import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { IsBoolean, IsIn, IsInt, IsNotEmpty, IsNumber, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min } from 'class-validator';
import { Trim } from '../../common/http/validation';
import { PAYMENT_METHODS, type PaymentMethod } from '../sales/sales.schemas';

const NULLABLE = { type: Number, nullable: true } as const;
const money = { maxDecimalPlaces: 3 };

export class RegisterDto {
  @ApiProperty({ example: 'Counter 1' }) @Trim() @IsString() @MaxLength(50) @IsNotEmpty({ message: 'Enter the register name' }) name: string;
  @ApiProperty({ example: 'C1', description: 'Short, for its bill numbers. Saved in capital letters.' })
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim().toUpperCase() : value)) @Matches(/^[A-Z0-9]{1,6}$/, { message: 'Use 1 to 6 letters or numbers' })
  code: string;
  @ApiProperty({ format: 'uuid' }) @IsUUID(undefined, { message: 'Select a store' }) branchId: string;
  @ApiProperty() @IsBoolean() active: boolean;
}

export class OpenRegisterDto {
  @ApiProperty({ example: 500, description: 'Cash in the drawer at the start' }) @IsNumber(money, { message: 'Enter the cash in the drawer' }) @Min(0) @Max(1e9) openingCash: number;
}
export class CashMoveDto {
  @ApiProperty({ enum: ['in', 'out'] }) @IsIn(['in', 'out']) type: 'in' | 'out';
  @ApiProperty({ example: 200 }) @IsNumber(money, { message: 'Enter the amount' }) @Min(0.001, { message: 'Enter the amount' }) @Max(1e9) amount: number;
  @ApiProperty({ example: 'Tea and snacks' }) @Trim() @IsString() @MaxLength(200) @IsNotEmpty({ message: 'Write down the reason' }) reason: string;
}
export class CloseRegisterDto {
  @ApiProperty({ example: 4320, description: 'What was counted in the drawer' }) @IsNumber(money, { message: 'Enter the counted cash' }) @Min(0) @Max(1e9) countedCash: number;
  @ApiProperty() @Trim() @IsString() @MaxLength(500) note: string;
}
export class SessionQueryDto {
  @ApiPropertyOptional({ format: 'uuid' }) @IsOptional() @IsUUID() registerId?: string;
  @ApiPropertyOptional({ enum: ['open', 'closed', 'all'], default: 'all' }) @IsOptional() @IsIn(['open', 'closed', 'all']) status: 'open' | 'closed' | 'all' = 'all';
  @ApiPropertyOptional({ default: 1 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100_000) page = 1;
}

export class OpenSessionView {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty() openedAt: string;
  @ApiProperty() openedBy: string;
}
export class RegisterView {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty() name: string;
  @ApiProperty() code: string;
  @ApiProperty({ format: 'uuid' }) branchId: string;
  @ApiProperty() branch: string;
  @ApiProperty({ description: 'It cannot be opened until its store is open again' }) storeClosed: boolean;
  @ApiProperty() active: boolean;
  @ApiProperty({ description: 'Was opened before: it keeps its store and cannot be deleted' }) used: boolean;
  @ApiProperty({ type: OpenSessionView, nullable: true }) session: OpenSessionView | null;
}
export class RegisterBranchView {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty() name: string;
}
export class RegistersView {
  @ApiProperty({ type: [RegisterView] }) registers: RegisterView[];
  @ApiProperty({ type: [RegisterBranchView], description: 'Stores to choose from' }) branches: RegisterBranchView[];
}

export class SessionRowView {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty({ format: 'uuid' }) registerId: string;
  @ApiProperty() register: string;
  @ApiProperty() branch: string;
  @ApiProperty({ enum: ['open', 'closed'] }) status: string;
  @ApiProperty() openedAt: string;
  @ApiProperty() openedBy: string;
  @ApiProperty() openingCash: number;
  @ApiProperty({ type: String, nullable: true }) closedAt: string | null;
  @ApiProperty() closedBy: string;
  @ApiProperty({ ...NULLABLE, description: 'Null while it is open: the cash is counted before anyone sees what is expected' }) expectedCash: number | null;
  @ApiProperty(NULLABLE) countedCash: number | null;
  @ApiProperty({ ...NULLABLE, description: 'Counted − expected. Less than 0: cash is missing' }) difference: number | null;
}
export class SessionPageView {
  @ApiProperty({ type: [SessionRowView] }) items: SessionRowView[];
  @ApiProperty() total: number;
  @ApiProperty() page: number;
  @ApiProperty() pageSize: number;
}
export class CashMoveView {
  @ApiProperty({ enum: ['in', 'out'] }) type: string;
  @ApiProperty() amount: number;
  @ApiProperty() reason: string;
  @ApiProperty() at: string;
  @ApiProperty() by: string;
}
class ClosingPaymentView {
  @ApiProperty({ enum: PAYMENT_METHODS }) method: PaymentMethod;
  @ApiProperty({ description: 'For bills, without the change' }) received: number;
  @ApiProperty({ description: 'For returns' }) refunded: number;
  @ApiProperty() net: number;
}
export class ClosingView {
  @ApiProperty({ type: [ClosingPaymentView], description: 'Only the methods that were used' }) payments: ClosingPaymentView[];
  @ApiProperty({ description: '`net` of all methods' }) total: number;
  @ApiProperty({ description: 'Given on the bills, without the cancelled ones' }) discounts: number;
  @ApiProperty({ description: 'Total of the cancelled bills' }) cancelled: number;
}
export class SessionView extends SessionRowView {
  @ApiProperty({ type: [CashMoveView] }) moves: CashMoveView[];
  @ApiProperty() note: string;
  @ApiProperty({ description: 'Bills of this session, without the cancelled ones' }) salesCount: number;
  @ApiProperty() cancelledCount: number;
  @ApiProperty({ ...NULLABLE, description: 'Null while it is open, like the expected cash' }) cashSales: number | null;
  @ApiProperty() returnsCount: number;
  @ApiProperty(NULLABLE) cashRefunds: number | null;
  @ApiProperty({ type: ClosingView, nullable: true, description: 'All that was paid at this register. Null while it is open' }) closing: ClosingView | null;
}
