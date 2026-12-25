import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsIn, IsInt, IsNotEmpty, IsObject, IsOptional, IsString, Matches, Max, MaxLength, Min, ValidateNested } from 'class-validator';
import { Trim } from '../../common/http/validation';

export const MAX_IMPORT_ROWS = 20_000;
/** Also keeps names out of the database that mean something there, such as "$set" or "a.b". */
const KEY = /^[a-zA-Z][a-zA-Z0-9]{0,39}$/;

export class ImportedFieldDto {
  @ApiProperty({ example: 'sellingPrice' }) @Matches(KEY) key: string;
  @ApiProperty({ example: 'Selling Price' }) @IsString() @MaxLength(100) label: string;
  @ApiPropertyOptional({ type: 'object', additionalProperties: { type: 'string' }, description: 'Label for each choice' }) @IsOptional() @IsObject()
  choices?: Record<string, string>;
}

/** The `details` of a new import. */
export class ImportDetailsDto {
  @ApiProperty({ example: 'items' }) @IsString() module: string;
  @ApiProperty({ example: 'items.csv' }) @Trim() @IsString() @IsNotEmpty() @MaxLength(255) fileName: string;
  @ApiProperty({ enum: ['skip', 'overwrite'], description: 'For records that exist already' }) @IsIn(['skip', 'overwrite']) duplicates: 'skip' | 'overwrite';
  @ApiProperty({ enum: ['.', ','], description: 'Decimal mark of the file, to write rows to a file again' }) @IsIn(['.', ',']) decimal: string;
  @ApiProperty({ type: [ImportedFieldDto] }) @IsArray() @ArrayMaxSize(200) @ValidateNested({ each: true }) @Type(() => ImportedFieldDto) fields: ImportedFieldDto[];
  @ApiProperty({ type: [String], example: ['category'], description: 'Fields whose new names may be created' }) @IsArray() @ArrayMaxSize(200) @IsString({ each: true }) createNames: string[];
  @ApiProperty({ description: 'Rows with problems in the preview, which are not sent' }) @IsInt() @Min(0) @Max(1e7) leftOut: number;
}

export class ImportQueryDto {
  @ApiProperty({ example: 'items' }) @IsString() module: string;
  @ApiPropertyOptional({ default: 1 }) @Type(() => Number) @IsOptional() @IsInt() @Min(1) @Max(100_000) page = 1;
}

export class ImportCheckView {
  @ApiProperty({ type: [String], description: 'Match values that exist already, in lower case' }) existing: string[];
  @ApiProperty({ type: 'object', additionalProperties: { type: 'array', items: { type: 'string' } }, example: { category: ['Snacks'] } }) newNames: Record<string, string[]>;
}

export class ImportUndoneView {
  @ApiProperty() at: string;
  @ApiProperty() removed: number;
  @ApiProperty({ description: 'Records that are already used' }) kept: number;
}
export class ImportSummaryView {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty() module: string;
  @ApiProperty() fileName: string;
  @ApiProperty({ enum: ['queued', 'running', 'done', 'failed'] }) status: string;
  @ApiProperty() createdAt: string;
  @ApiProperty({ description: 'Name of the person' }) createdBy: string;
  @ApiProperty({ enum: ['skip', 'overwrite'] }) duplicates: string;
  @ApiProperty() total: number;
  @ApiProperty() processed: number;
  @ApiProperty() added: number;
  @ApiProperty() updated: number;
  @ApiProperty() skipped: number;
  @ApiProperty() failed: number;
  @ApiProperty() leftOut: number;
  @ApiProperty() canUndo: boolean;
  @ApiProperty({ type: ImportUndoneView, nullable: true }) undone: ImportUndoneView | null;
}
export class ImportProblemView {
  @ApiProperty() row: number;
  @ApiProperty({ enum: ['skipped', 'failed'] }) kind: string;
  @ApiProperty() message: string;
  @ApiProperty({ type: 'object', additionalProperties: true }) values: Record<string, unknown>;
}
export class ImportView extends ImportSummaryView {
  @ApiProperty({ type: [ImportedFieldDto] }) fields: ImportedFieldDto[];
  @ApiProperty({ enum: ['.', ','] }) decimal: string;
  @ApiProperty({ type: [ImportProblemView], description: 'Rows that were not imported. Empty while the import runs, and after 90 days.' }) problems: ImportProblemView[];
}
export class ImportPageView {
  @ApiProperty({ type: [ImportSummaryView] }) items: ImportSummaryView[];
  @ApiProperty() total: number;
}
