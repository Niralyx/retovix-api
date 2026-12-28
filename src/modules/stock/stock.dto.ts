import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsIn, IsInt, IsISO8601, IsNumber, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, ValidateIf, ValidateNested } from 'class-validator';
import { DaysQueryDto } from '../../common/http/days';
import { Trim } from '../../common/http/validation';

const NULLABLE = { type: Number, nullable: true } as const;

/** Why stock changes, and in which direction it may go. */
export const ADJUSTMENT_REASONS = {
  made: 'in', received: 'in', opening: 'in', count: 'both', found: 'in', damaged: 'out', expired: 'out', lost: 'out', own_use: 'out', other: 'both',
} as const;
export type AdjustmentReason = keyof typeof ADJUSTMENT_REASONS;
const REASONS = Object.keys(ADJUSTMENT_REASONS);
export const MAX_ADJUSTMENT_LINES = 100;
export const MAX_QUANTITY = 1e7;

export class StockAdjustmentLineDto {
  @ApiProperty({ format: 'uuid', description: 'From GET /tenant/stock' }) @IsUUID(undefined, { message: 'Select an item' }) variantId: string;
  @ApiProperty({ example: -2, description: 'The change, not the new quantity. Less than 0 takes out.' })
  @IsNumber({ maxDecimalPlaces: 3 }, { message: 'Enter the quantity' }) @Min(-MAX_QUANTITY) @Max(MAX_QUANTITY)
  quantity: number;
  @ApiProperty({ ...NULLABLE, example: 50, description: 'Cost of one, for stock that comes in. Stock that goes out leaves at its average cost.' })
  @ValidateIf(({ unitCost }: StockAdjustmentLineDto) => unitCost !== null) @IsNumber({ maxDecimalPlaces: 3 }, { message: 'Enter the cost price' }) @Min(0) @Max(1e9)
  unitCost: number | null;
}

export class StockAdjustmentDto {
  @ApiProperty({ format: 'uuid', description: 'From GET /tenant/stock/options' }) @IsUUID(undefined, { message: 'Select a store' }) branchId: string;
  @ApiProperty({ example: '2026-04-01', description: 'Not in the future' }) @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'Select a date' }) @IsISO8601({ strict: true }, { message: 'Select a date' }) date: string;
  @ApiProperty({ enum: REASONS, description: '`made`, `received`, `opening` and `found` only add, `damaged`, `expired`, `lost` and `own_use` only take out. `other` needs a note.' }) @IsIn(REASONS, { message: 'Select a reason' }) reason: AdjustmentReason;
  @ApiProperty({ example: 'COUNT-7' }) @Trim() @IsString() @MaxLength(50) reference: string;
  @ApiProperty() @Trim() @IsString() @MaxLength(500) note: string;
  @ApiProperty({ type: [StockAdjustmentLineDto] })
  @IsArray() @ArrayMinSize(1, { message: 'Add at least one item' }) @ArrayMaxSize(MAX_ADJUSTMENT_LINES) @ValidateNested({ each: true }) @Type(() => StockAdjustmentLineDto)
  lines: StockAdjustmentLineDto[];
}

class PageDto {
  @ApiPropertyOptional({ default: '' }) @IsOptional() @Trim() @IsString() @MaxLength(100) search = '';
  @ApiPropertyOptional({ default: 1 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100_000) page = 1;
}
export class StockAdjustmentQueryDto extends PageDto {}
export class StockQueryDto extends PageDto {
  @ApiProperty({ format: 'uuid' }) @IsUUID() branchId: string;
}

export class StockRowView {
  @ApiProperty({ format: 'uuid' }) variantId: string;
  @ApiProperty({ example: 'Shirt (Red / S)' }) name: string;
  @ApiProperty() sku: string;
  @ApiProperty({ description: 'Name of the unit' }) unit: string;
  @ApiProperty({ description: 'Digits after the point that its quantity may have' }) decimals: number;
  @ApiProperty() onHand: number;
  @ApiProperty({ ...NULLABLE, description: 'Average cost of what is there, else the cost price of the item' }) unitCost: number | null;
}
export class StockPageView {
  @ApiProperty({ type: [StockRowView] }) items: StockRowView[];
  @ApiProperty({ description: 'Items; one with variants counts once' }) total: number;
  @ApiProperty() page: number;
  @ApiProperty() pageSize: number;
}

export class StockBranchView {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty() name: string;
}
export class StockOptionsView {
  @ApiProperty({ type: [StockBranchView] }) branches: StockBranchView[];
  @ApiProperty({ example: '2026-04-01', description: 'In the timezone of the business' }) today: string;
}

export class StockAdjustmentRowView {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty({ example: 'ADJ-00001' }) number: string;
  @ApiProperty() date: string;
  @ApiProperty() branch: string;
  @ApiProperty({ enum: REASONS }) reason: string;
  @ApiProperty() reference: string;
  @ApiProperty() note: string;
  @ApiProperty() itemsCount: number;
  @ApiProperty({ description: 'Change of the stock value' }) value: number;
  @ApiProperty() createdBy: string;
  @ApiProperty() createdAt: string;
  @ApiProperty({ description: 'Its stock was put back' }) reversed: boolean;
}
export class StockHistoryQueryDto extends DaysQueryDto {
  @ApiPropertyOptional({ format: 'uuid', description: 'One store. Without it: all that you may see' }) @IsOptional() @IsUUID(undefined, { message: 'Select a store' }) branchId?: string;
  @ApiPropertyOptional({ format: 'uuid' }) @IsOptional() @IsUUID(undefined, { message: 'Select a variant' }) variantId?: string;
  @ApiPropertyOptional({ default: 1 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100_000) page = 1;
}
export class StockMoveView {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty({ description: 'When it was saved' }) at: string;
  @ApiProperty({ type: String, nullable: true, example: '2026-12-01', description: 'Set when it was entered for another business day' }) forDate: string | null;
  @ApiProperty() store: string;
  @ApiProperty({ example: 'M / Red', description: 'Empty for an item without variants' }) variant: string;
  @ApiProperty({ example: -2, description: 'Less than 0 went out' }) change: number;
  @ApiProperty({ description: 'In that store, after it' }) after: number;
  @ApiProperty({ enum: ['adjustment', 'import', 'sale', 'return'] }) source: 'adjustment' | 'import' | 'sale' | 'return';
  @ApiProperty({ description: 'A cancelled bill, or an adjustment or import that was undone' }) undone: boolean;
  @ApiProperty({ format: 'uuid', description: 'Of the bill, return, adjustment or import' }) refId: string;
  @ApiProperty({ example: 'C1/26-27/00042', description: 'Its number, or the file name of an import' }) number: string;
  @ApiProperty({ description: 'Empty when it is not known' }) by: string;
  @ApiProperty({ description: 'Adjustments: one of their reasons. Returns and cancelled bills: what was written down' }) reason: string;
}
class StockChoiceView {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty() name: string;
}
export class StockHistoryView {
  @ApiProperty() name: string;
  @ApiProperty() unit: string;
  @ApiProperty({ description: 'Now, in the chosen stores and variants' }) onHand: number;
  @ApiProperty({ type: [StockChoiceView], description: 'That you may see, also closed ones' }) stores: StockChoiceView[];
  @ApiProperty({ type: [StockChoiceView], description: 'Empty for an item without variants' }) variants: StockChoiceView[];
  @ApiProperty({ example: '2026-12-25', description: 'In the timezone of the business' }) today: string;
  @ApiProperty({ type: [StockMoveView] }) items: StockMoveView[];
  @ApiProperty() total: number;
  @ApiProperty() page: number;
  @ApiProperty() pageSize: number;
}
export class StockAdjustmentPageView {
  @ApiProperty({ type: [StockAdjustmentRowView] }) items: StockAdjustmentRowView[];
  @ApiProperty() total: number;
  @ApiProperty() page: number;
  @ApiProperty() pageSize: number;
}
export class StockAdjustmentLineView {
  @ApiProperty({ format: 'uuid' }) variantId: string;
  @ApiProperty() name: string;
  @ApiProperty() sku: string;
  @ApiProperty() unit: string;
  @ApiProperty() before: number;
  @ApiProperty() change: number;
  @ApiProperty() after: number;
  @ApiProperty({ description: 'Change of the stock value' }) value: number;
}
export class StockReversalView {
  @ApiProperty() at: string;
  @ApiProperty() by: string;
}
export class StockAdjustmentView extends StockAdjustmentRowView {
  @ApiProperty({ type: [StockAdjustmentLineView] }) lines: StockAdjustmentLineView[];
  @ApiProperty({ type: StockReversalView, nullable: true }) reversal: StockReversalView | null;
}
