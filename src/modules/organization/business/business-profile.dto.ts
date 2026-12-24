import { ApiProperty, ApiPropertyOptional, OmitType, PartialType } from '@nestjs/swagger';
import { Matches, ValidateIf } from 'class-validator';
import { UpperCase } from '../../../common/http/validation';
import { VERTICALS, type Vertical } from './business-types';
import { BusinessSetupDto, GSTIN } from './organization-setup.dto';

/** Country and business type stay: tax rates and the first branch were set up from them. */
export class UpdateBusinessProfileDto extends PartialType(
  OmitType(BusinessSetupDto, ['vertical', 'businessType', 'country', 'gstin', 'plan', 'billing'] as const),
  { skipNullProperties: false },
) {
  @ApiPropertyOptional({ example: '33AABCS1429B1ZS', description: 'Empty text removes it.' })
  @UpperCase() @ValidateIf((_, value) => value !== undefined && value !== '')
  @Matches(GSTIN, { message: 'Enter a valid 15 digit GSTIN number' })
  gstin?: string;
}

export class BusinessProfileView {
  @ApiProperty({ format: 'uuid' }) tenantId: string;
  @ApiProperty({ example: '60148273915' }) orgId: string;
  @ApiProperty({ enum: VERTICALS }) vertical: Vertical;
  @ApiProperty({ example: 'grocery' }) businessType: string;
  @ApiProperty({ example: 'Grocery & Departmental Store' }) businessTypeLabel: string;
  @ApiProperty({ example: 'Siva Mart' }) businessName: string;
  @ApiProperty({ example: '+919840112233' }) phone: string;
  @ApiProperty({ example: 'IN' }) country: string;
  @ApiProperty({ example: 'Tamil Nadu' }) state: string;
  @ApiProperty({ example: '33AABCS1429B1ZS', description: 'Empty when not registered' }) gstin: string;
  @ApiProperty({ example: '42 Anna Salai' }) street: string;
  @ApiProperty({ example: 'Chennai' }) city: string;
  @ApiProperty({ example: '600002' }) postalCode: string;
  @ApiProperty({ example: 'en' }) language: string;
  @ApiProperty({ example: 'Asia/Kolkata' }) timezone: string;
  @ApiProperty({ example: 'INR' }) currency: string;
  @ApiProperty({ example: 4, description: '4 means April to March' }) fiscalYearStartMonth: number;
  @ApiProperty({ example: '2026-04-01', format: 'date' }) inventoryStartDate: string;
}
