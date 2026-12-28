import { ApiProperty } from '@nestjs/swagger';
import { ArrayMinSize, ArrayUnique, IsArray, IsBoolean, IsIn, IsInt, IsNotEmpty, IsPhoneNumber, IsString, Matches, MaxLength, Min, ValidateIf } from 'class-validator';
import { Trim, UpperCase } from '../../common/http/validation';
import { BILLING_CYCLES, type BillingCycle } from '../organization/billing/plans';
import { SUBSCRIPTION_STATES } from '../organization/billing/organization-billing.dto';
import { GSTIN } from '../organization/business/organization-setup.dto';
import { DAYS, TIME } from '../organization/onboarding/onboarding.dto';

const filled = (key: string) => ValidateIf((dto: Record<string, unknown>) => dto[key] !== '');
const PRICE = { example: 319_800, description: 'The price for all stores that the person has seen and accepted, in paise. The answer is 409 when it is another one by now' };

export class StoreDto {
  @ApiProperty({ example: 'Anna Nagar' }) @Trim() @IsString() @MaxLength(100) @IsNotEmpty({ message: 'Enter the store name' })
  name: string;
  @ApiProperty({ example: 'ANNA', description: 'Unique in the business' }) @UpperCase() @Matches(/^[A-Z0-9]{2,6}$/, { message: 'Use 2 to 6 letters or numbers' })
  code: string;
  @ApiProperty({ example: '+919840112233', description: 'Empty: bills show the one of the business' }) @Trim() @filled('phone') @IsPhoneNumber(undefined, { message: 'Enter a valid phone number' })
  phone: string;
  @ApiProperty({ example: '12 Second Avenue' }) @Trim() @IsString() @MaxLength(200)
  street: string;
  @ApiProperty({ example: '' }) @Trim() @IsString() @MaxLength(200)
  line2: string;
  @ApiProperty({ example: 'Chennai' }) @Trim() @IsString() @MaxLength(80)
  city: string;
  @ApiProperty({ example: 'Tamil Nadu' }) @Trim() @IsString({ message: 'Select a state' }) @MaxLength(80) @IsNotEmpty({ message: 'Select a state' })
  state: string;
  @ApiProperty({ example: '600040' }) @Trim() @IsString() @MaxLength(20)
  postalCode: string;
  @ApiProperty({ example: '', description: 'Empty: the one of the business. A store in another state of India needs its own' }) @UpperCase() @filled('taxNumber') @Matches(GSTIN, { message: 'Enter a valid 15 digit GSTIN number' })
  taxNumber: string;
  @ApiProperty({ example: '09:00' }) @Matches(TIME, { message: 'Choose the opening time' })
  openTime: string;
  @ApiProperty({ example: '21:00', description: 'Earlier than the opening time means after midnight' }) @Matches(TIME, { message: 'Choose the closing time' })
  closeTime: string;
  @ApiProperty({ enum: DAYS, isArray: true }) @IsArray() @ArrayUnique() @IsIn(DAYS, { each: true }) @ArrayMinSize(1, { message: 'Select at least one open day' })
  workingDays: string[];
}

export class NewStoreDto extends StoreDto {
  @ApiProperty(PRICE) @IsInt() @Min(0)
  priceMinor: number;
}

export class StoreStatusDto {
  @ApiProperty({ description: 'False closes the store. Its bills and stock stay' }) @IsBoolean()
  active: boolean;
  @ApiProperty({ ...PRICE, required: false, description: `Only to open it again. ${PRICE.description}` }) @ValidateIf((dto: StoreStatusDto) => dto.active) @IsInt() @Min(0)
  priceMinor?: number;
}

export class StoreView extends StoreDto {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty() active: boolean;
  @ApiProperty({ description: 'How many items have stock there' }) itemsInStock: number;
  @ApiProperty({ description: 'It is in another state than its GSTIN, so its bills are not right' }) wrongGstin: boolean;
}

export class StorePriceView {
  @ApiProperty({ type: Number, nullable: true, example: 5, description: 'Most open stores of the plan. Null: no limit' }) maxStores: number | null;
  @ApiProperty({ example: 'Professional' }) planName: string;
  @ApiProperty({ enum: BILLING_CYCLES }) billing: BillingCycle;
  @ApiProperty({ enum: SUBSCRIPTION_STATES }) status: (typeof SUBSCRIPTION_STATES)[number];
  @ApiProperty({ type: Date, nullable: true }) trialEndsAt: Date | null;
  @ApiProperty({ example: 'INR' }) currency: string;
  @ApiProperty({ example: 159_900, description: 'For all open stores and the whole month or year, in paise, without tax' }) nowMinor: number;
  @ApiProperty({ example: 319_800, description: 'With one store more' }) oneMoreMinor: number;
  @ApiProperty({ example: 0, description: 'With one store less' }) oneLessMinor: number;
}

export class StoresView {
  @ApiProperty({ type: [StoreView] }) stores: StoreView[];
  @ApiProperty({ example: 'IN' }) country: string;
  @ApiProperty({ example: '33AABCS1429B1ZS', description: 'GSTIN of the business, empty without one' }) taxNumber: string;
  @ApiProperty({ type: StorePriceView }) price: StorePriceView;
}
