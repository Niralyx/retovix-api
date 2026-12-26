import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsUUID } from 'class-validator';

export class ExportQueryDto {
  @ApiPropertyOptional({ format: 'uuid', description: '`next` of the part before' }) @IsOptional() @IsUUID() after?: string;
}

export class ExportListView {
  @ApiProperty({ example: 'bills' }) id: string;
  @ApiProperty({ example: 'Bills' }) name: string;
  @ApiProperty({ type: [String], example: ['Number', 'Date'] }) columns: string[];
  @ApiProperty({ description: 'Records to read, for the progress. One can give several rows.' }) records: number;
}
export class ExportOverviewView {
  @ApiProperty() businessName: string;
  @ApiProperty({ example: '2026-04-01', description: 'In the timezone of the business' }) today: string;
  @ApiProperty({ type: [ExportListView] }) lists: ExportListView[];
}
export class ExportPartView {
  @ApiProperty({ type: 'array', items: { type: 'array', items: { oneOf: [{ type: 'string' }, { type: 'number' }], nullable: true } }, description: 'In the order of the columns' })
  rows: (string | number | null)[][];
  @ApiProperty({ description: 'Records in this part' }) records: number;
  @ApiProperty({ type: String, nullable: true, description: 'Null: this was the last part' }) next: string | null;
}
