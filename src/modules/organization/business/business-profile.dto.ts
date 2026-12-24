import { ApiProperty, ApiPropertyOptional, OmitType, PartialType } from '@nestjs/swagger';
import { IsIn, IsNotEmpty, IsOptional, IsString, IsUrl, Matches, MaxLength, ValidateIf } from 'class-validator';
import { Trim, UpperCase } from '../../../common/http/validation';
import { DATE_FORMATS, VERTICALS, type Vertical } from './business-types';
import { BusinessSetupDto, GSTIN } from './organization-setup.dto';

const entered = (_: unknown, value: unknown) => value !== undefined && value !== '';

/** The country stays: tax rates were set up from it. */
export class UpdateBusinessProfileDto extends PartialType(
  OmitType(BusinessSetupDto, ['vertical', 'businessType', 'country', 'gstin', 'plan', 'billing'] as const),
  { skipNullProperties: false },
) {
  @ApiPropertyOptional({ example: '33AABCS1429B1ZS', description: 'Empty text removes it.' })
  @UpperCase() @ValidateIf(entered)
  @Matches(GSTIN, { message: 'Enter a valid 15 digit GSTIN number' })
  gstin?: string;

  @ApiPropertyOptional({ example: 'grocery', description: 'A code from GET /organization/business-types for the vertical of this business. The modules of the branches stay as they are.' })
  @ValidateIf((_, value) => value !== undefined) @IsString({ message: 'Select your business type' }) @IsNotEmpty({ message: 'Select your business type' })
  businessType?: string;

  @ApiPropertyOptional({ example: 'https://sivamart.in', description: 'Empty text removes it.' })
  @Trim() @ValidateIf(entered) @MaxLength(200) @IsUrl({ protocols: ['http', 'https'] }, { message: 'Enter a valid website address' })
  website?: string;

  @ApiPropertyOptional({ example: 'Near Central Station' }) @Trim() @IsOptional() @IsString() @MaxLength(200)
  line2?: string;

  @ApiPropertyOptional({ enum: DATE_FORMATS }) @ValidateIf((_, value) => value !== undefined) @IsIn(DATE_FORMATS, { message: 'Select a date format' })
  dateFormat?: string;
}

export class BusinessProfileView {
  @ApiProperty({ format: 'uuid' }) tenantId: string;
  @ApiProperty({ example: '60148273915' }) orgId: string;
  @ApiProperty({ enum: VERTICALS }) vertical: Vertical;
  @ApiProperty({ example: 'grocery' }) businessType: string;
  @ApiProperty({ example: 'Grocery & Departmental Store' }) businessTypeLabel: string;
  @ApiProperty({ example: 'Siva Mart' }) businessName: string;
  @ApiProperty({ example: '+919840112233' }) phone: string;
  @ApiProperty({ example: 'accounts@sivamart.in', description: 'The one of the owner until another is saved' }) email: string;
  @ApiProperty({ example: 'https://sivamart.in', description: 'May be empty' }) website: string;
  @ApiProperty({ type: String, nullable: true, example: 'data:image/png;base64,iVBORw0KGgo', description: 'The picture itself as a data URL' }) logo: string | null;
  @ApiProperty({ example: 'IN' }) country: string;
  @ApiProperty({ example: 'Tamil Nadu' }) state: string;
  @ApiProperty({ example: '33AABCS1429B1ZS', description: 'Empty when not registered' }) gstin: string;
  @ApiProperty({ example: '42 Anna Salai' }) street: string;
  @ApiProperty({ example: 'Near Central Station' }) line2: string;
  @ApiProperty({ example: 'Chennai' }) city: string;
  @ApiProperty({ example: '600002' }) postalCode: string;
  @ApiProperty({ example: 'en' }) language: string;
  @ApiProperty({ enum: DATE_FORMATS }) dateFormat: string;
  @ApiProperty({ example: 'Asia/Kolkata' }) timezone: string;
  @ApiProperty({ example: 'INR' }) currency: string;
  @ApiProperty({ example: 4, description: '4 means April to March' }) fiscalYearStartMonth: number;
  @ApiProperty({ example: '2026-04-01', format: 'date' }) inventoryStartDate: string;
}
