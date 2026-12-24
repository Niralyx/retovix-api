import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { IsBoolean, IsIn, IsNotEmpty, IsNumber, IsOptional, IsString, Matches, Max, MaxLength, Min, Validate, ValidateIf } from 'class-validator';
import { Trim, UpperCase } from '../../../common/http/validation';
import { GSTIN, IsCalendarDate } from '../business/organization-setup.dto';

export const REGISTRATION_TYPES = ['regular', 'composition'] as const;
export type RegistrationType = (typeof REGISTRATION_TYPES)[number];

const registered = (dto: GstSettingsDto) => dto.registered;

/** Without a registration only `registered: false` is needed; the rest is ignored. */
export class GstSettingsDto {
  @ApiProperty() @IsBoolean()
  registered: boolean;
  @ApiPropertyOptional({ enum: REGISTRATION_TYPES }) @ValidateIf(registered) @IsIn(REGISTRATION_TYPES, { message: 'Select a registration type' })
  registrationType?: RegistrationType;
  @ApiPropertyOptional({ example: '33AABCS1429B1ZS', description: 'Only the format is checked, not whether it is registered.' })
  @ValidateIf(registered) @UpperCase() @Matches(GSTIN, { message: 'Enter a valid 15 digit GSTIN number' })
  gstin?: string;
  @ApiPropertyOptional({ example: 'Siva Foods Private Limited' }) @ValidateIf(registered) @Trim() @IsOptional() @IsString() @MaxLength(150)
  legalName?: string;
  @ApiPropertyOptional({ example: 'Siva Mart' }) @ValidateIf(registered) @Trim() @IsOptional() @IsString() @MaxLength(150)
  tradeName?: string;
  @ApiPropertyOptional({ type: String, format: 'date', nullable: true, example: '2024-04-01' })
  @ValidateIf(registered) @IsOptional() @Validate(IsCalendarDate, { message: 'Select a valid date' })
  registeredOn?: string | null;
}

export class GstSettingsView {
  @ApiProperty() registered: boolean;
  @ApiProperty({ enum: REGISTRATION_TYPES }) registrationType: string;
  @ApiProperty({ example: '33AABCS1429B1ZS' }) gstin: string;
  @ApiProperty() legalName: string;
  @ApiProperty() tradeName: string;
  @ApiProperty({ type: String, format: 'date', nullable: true }) registeredOn: string | null;
}

export class TaxRateDto {
  @ApiProperty({ example: 'GST 12%' }) @Trim() @IsString() @MaxLength(50) @IsNotEmpty({ message: 'Enter the tax name' })
  name: string;
  @ApiProperty({ example: 12, description: 'Up to 2 decimals' })
  @IsNumber({ maxDecimalPlaces: 2 }, { message: 'Enter the rate' }) @Min(0, { message: 'Enter at least 0' }) @Max(100, { message: 'Enter at most 100' })
  ratePercent: number;
}

export class UpdateTaxRateDto extends PartialType(TaxRateDto, { skipNullProperties: false }) {
  @ApiPropertyOptional() @ValidateIf((_, value) => value !== undefined) @IsBoolean()
  active?: boolean;
}

export class DefaultTaxDto {
  @ApiProperty({ type: String, format: 'uuid', nullable: true, description: 'Null: new products start without tax' })
  @ValidateIf((_, value) => value !== null) @IsString({ message: 'Select a tax' })
  taxRateId: string | null;
  @ApiProperty({ description: 'The selling price already contains the tax' }) @IsBoolean()
  pricesIncludeTax: boolean;
}

export class TaxRateView {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty({ example: 'GST 5%' }) name: string;
  @ApiProperty({ example: 5 }) ratePercent: number;
  @ApiProperty() active: boolean;
  @ApiProperty() isDefault: boolean;
}

export class TaxRatesView {
  @ApiProperty({ type: [TaxRateView] }) rates: TaxRateView[];
  @ApiProperty() pricesIncludeTax: boolean;
}
