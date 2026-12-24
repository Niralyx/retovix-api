import { ApiProperty, OmitType } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize, ArrayMinSize, ArrayUnique, IsArray, IsBoolean, IsEmail, IsFQDN, IsIn, IsInt, IsISO31661Alpha2, IsISO4217CurrencyCode, IsNotEmpty,
  IsNumber, IsPhoneNumber, IsString, IsTimeZone, Matches, Max, MaxLength, Min, ValidateIf, ValidateNested,
} from 'class-validator';
import { LowerCase, Trim, UpperCase } from '../../../common/http/validation';
import { MODULE_CODES } from '../business/business-modules';
import { UNIT_CODES } from '../business/organization-seed';

/** Field names are the ones of the setup forms, so errors appear below the right field. */
const DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const STAFF_ROLES = ['Manager', 'Cashier', 'Inventory staff', 'Accountant'];
export const SKIPPABLE_STEPS = [6, 7, 8];

export class SetupAddress {
  @ApiProperty({ example: 'IN', description: 'Cannot change after the business was created' }) @UpperCase() @IsISO31661Alpha2({ message: 'Select country' })
  country: string;
  @ApiProperty({ example: 'Tamil Nadu' }) @Trim() @IsString({ message: 'Select a state' }) @MaxLength(80) @IsNotEmpty({ message: 'Select a state' })
  state: string;
  @ApiProperty({ example: 'Chennai' }) @Trim() @IsString({ message: 'Select a city' }) @MaxLength(80) @IsNotEmpty({ message: 'Select a city' })
  city: string;
  @ApiProperty({ example: '42 Anna Salai' }) @Trim() @IsString() @MaxLength(200) @IsNotEmpty({ message: 'Enter the address' })
  line1: string;
  @ApiProperty({ example: '' }) @Trim() @IsString() @MaxLength(200)
  line2: string;
  @ApiProperty({ example: '600002' }) @Trim() @IsString() @MaxLength(20)
  postalCode: string;
}

export class BusinessDetailsDto {
  @ApiProperty({ example: 'Siva Mart' }) @Trim() @IsString() @MaxLength(100) @IsNotEmpty({ message: 'Enter the shop display name' })
  displayName: string;
  @ApiProperty({ example: 'Siva Foods Private Limited' }) @Trim() @IsString() @MaxLength(150) @IsNotEmpty({ message: 'Enter the legal business name' })
  legalName: string;
  @ApiProperty({ example: '33AABCS1429B1ZS', description: 'Empty when not registered. In India the GSTIN.' }) @UpperCase() @IsString() @MaxLength(30)
  taxNumber: string;
  @ApiProperty({ example: '+919840112233' }) @Trim() @IsPhoneNumber(undefined, { message: 'Enter a valid phone number' })
  phone: string;
  @ApiProperty({ example: 'accounts@sivamart.in' }) @LowerCase() @MaxLength(254) @IsEmail({}, { message: 'Enter a valid email address' })
  email: string;
  @ApiProperty({ type: SetupAddress }) @IsNotEmpty({ message: 'Enter the address' }) @ValidateNested() @Type(() => SetupAddress)
  address: SetupAddress;
}

const taxOn = (dto: CurrencyTaxDto) => dto.taxEnabled;

export class CurrencyTaxDto {
  @ApiProperty({ example: 'INR' }) @IsISO4217CurrencyCode({ message: 'Select a currency' })
  currency: string;
  @ApiProperty({ example: 'Asia/Kolkata' }) @IsTimeZone({ message: 'Select a timezone' })
  timezone: string;
  @ApiProperty() @IsBoolean()
  taxEnabled: boolean;
  @ApiProperty({ example: 'GST' }) @ValidateIf(taxOn) @Trim() @IsString() @MaxLength(20) @IsNotEmpty({ message: 'Enter a tax label' })
  taxName: string;
  @ApiProperty({ type: Number, nullable: true, example: 5 })
  @ValidateIf(taxOn) @IsNumber({ maxDecimalPlaces: 2 }, { message: 'Enter the default tax rate' }) @Min(0) @Max(100, { message: 'Enter at most 100' })
  taxRatePercent: number | null;
  @ApiProperty() @IsBoolean()
  taxInclusive: boolean;
}

export class BranchDto {
  @ApiProperty({ example: 'Chennai Main' }) @Trim() @IsString() @MaxLength(100) @IsNotEmpty({ message: 'Enter the branch name' })
  branchName: string;
  @ApiProperty({ example: 'CHE1', description: 'Starts the invoice numbers' }) @UpperCase() @Matches(/^[A-Z0-9]{2,6}$/, { message: 'Use 2-6 uppercase letters or digits' })
  branchCode: string;
  @ApiProperty({ example: '+919840112233', description: 'May be empty' })
  @Trim() @ValidateIf((dto: BranchDto) => dto.branchPhone !== '') @IsPhoneNumber(undefined, { message: 'Enter a valid phone number' })
  branchPhone: string;
  @ApiProperty({ example: '09:00' }) @Matches(TIME, { message: 'Choose opening time' })
  openTime: string;
  @ApiProperty({ example: '21:00', description: 'Earlier than the opening time means after midnight' }) @Matches(TIME, { message: 'Choose closing time' })
  closeTime: string;
  @ApiProperty({ enum: DAYS, isArray: true, example: ['mon', 'tue'] })
  @IsArray() @ArrayUnique() @IsIn(DAYS, { each: true }) @ArrayMinSize(1, { message: 'Select at least one open day' })
  workingDays: string[];
}

export class ModulesDto {
  @ApiProperty({ enum: MODULE_CODES, isArray: true, description: 'The modules that are on. All others are switched off.' })
  @IsArray() @ArrayUnique() @IsIn(MODULE_CODES, { each: true, message: 'Unknown module' })
  enabled: string[];
}

export class StarterProduct {
  @ApiProperty({ example: 'Butter Croissant' }) @Trim() @IsString() @MaxLength(150) @IsNotEmpty({ message: 'Enter product name' })
  name: string;
  @ApiProperty({ example: 'BAK-101' }) @Trim() @IsString() @MaxLength(60) @IsNotEmpty({ message: 'Enter SKU or barcode' })
  sku: string;
  @ApiProperty({ example: 'Breads' }) @Trim() @IsString({ message: 'Choose a category' }) @IsNotEmpty({ message: 'Choose a category' })
  category: string;
  @ApiProperty({ enum: UNIT_CODES }) @IsIn(UNIT_CODES, { message: 'Choose a unit' })
  unit: string;
  @ApiProperty({ example: 65 }) @IsNumber({ maxDecimalPlaces: 3 }, { message: 'Enter selling price' }) @Min(0) @Max(1e9)
  price: number;
  @ApiProperty({ type: Number, nullable: true, example: 5 })
  @ValidateIf((dto: StarterProduct) => dto.taxRate !== null) @IsNumber({ maxDecimalPlaces: 2 }, { message: 'Enter a tax rate' }) @Min(0) @Max(100)
  taxRate: number | null;
}

export class CatalogDto {
  @ApiProperty({ type: [String], example: ['Breads'] })
  @IsArray() @ArrayMaxSize(100) @ArrayUnique() @IsString({ each: true }) @MaxLength(60, { each: true }) @IsNotEmpty({ each: true })
  @ArrayMinSize(1, { message: 'Add at least one category' })
  categories: string[];
  @ApiProperty({ type: [StarterProduct] }) @IsArray() @ArrayMinSize(1) @ArrayMaxSize(100) @ValidateNested({ each: true }) @Type(() => StarterProduct)
  starterProducts: StarterProduct[];
}

export class OpeningStockItem {
  @ApiProperty({ example: 'BAK-101', description: 'SKU of a product from step 5' }) @Trim() @IsString() @IsNotEmpty({ message: 'Enter SKU' })
  sku: string;
  @ApiProperty({ example: 'Butter Croissant' }) @Trim() @IsString() @MaxLength(150) @IsNotEmpty({ message: 'Enter product name' })
  name: string;
  @ApiProperty({ example: 40 }) @IsNumber({ maxDecimalPlaces: 3 }, { message: 'Enter quantity' }) @Min(0) @Max(1e9)
  quantity: number;
  @ApiProperty({ example: 28 }) @IsNumber({ maxDecimalPlaces: 3 }, { message: 'Enter unit cost' }) @Min(0) @Max(1e9)
  unitCost: number;
}

export class OpeningStockDto {
  @ApiProperty({ type: [OpeningStockItem] }) @IsArray() @ArrayMaxSize(100) @ValidateNested({ each: true }) @Type(() => OpeningStockItem)
  items: OpeningStockItem[];
}

const customServer = (dto: EmailSenderDto) => dto.mode === 'custom';

export class EmailSenderDto {
  @ApiProperty({ enum: ['platform', 'custom'], description: 'The details of an own server are only kept. Emails use it once its password can be saved.' })
  @IsIn(['platform', 'custom']) mode: 'platform' | 'custom';
  @ApiProperty({ example: 'smtp.sivamart.in' }) @ValidateIf(customServer) @LowerCase() @IsFQDN({}, { message: 'Enter SMTP host' })
  host: string;
  @ApiProperty({ type: Number, nullable: true, enum: [465, 587, 2525] }) @ValidateIf(customServer) @IsInt() @IsIn([465, 587, 2525], { message: 'Use port 465, 587 or 2525' })
  port: number | null;
  @ApiProperty() @IsBoolean()
  secure: boolean;
  @ApiProperty() @ValidateIf(customServer) @Trim() @IsString() @MaxLength(254) @IsNotEmpty({ message: 'Enter SMTP username' })
  username: string;
  @ApiProperty() @ValidateIf(customServer) @Trim() @IsString() @MaxLength(100) @IsNotEmpty({ message: 'Enter sender name' })
  fromName: string;
  @ApiProperty() @ValidateIf(customServer) @LowerCase() @IsEmail({}, { message: 'Enter sender email' })
  fromEmail: string;
}

export class StaffInvite {
  @ApiProperty({ example: 'cashier@sivamart.in' }) @LowerCase() @MaxLength(254) @IsEmail({}, { message: 'Enter a valid email' })
  email: string;
  @ApiProperty({ enum: STAFF_ROLES }) @IsIn(STAFF_ROLES, { message: 'Select a role' })
  role: string;
  @ApiProperty({ example: 'Chennai Main' }) @Trim() @IsString() @MaxLength(100) @IsNotEmpty({ message: 'Enter branch' })
  branchName: string;
}

export class StaffInvitesDto {
  @ApiProperty({ type: [StaffInvite] }) @IsArray() @ArrayMaxSize(50) @ValidateNested({ each: true }) @Type(() => StaffInvite)
  invites: StaffInvite[];
}

export class SkipStepDto {
  @ApiProperty({ enum: SKIPPABLE_STEPS }) @IsIn(SKIPPABLE_STEPS, { message: 'This step cannot be skipped' })
  step: number;
}

class CurrencyTaxView extends CurrencyTaxDto {
  @ApiProperty({ description: 'True after the first sale' }) currencyLocked: boolean;
}

class ModuleView {
  @ApiProperty({ enum: MODULE_CODES }) code: string;
  @ApiProperty() name: string;
  @ApiProperty() description: string;
  @ApiProperty({ example: 'R2' }) release: string;
  @ApiProperty({ description: 'Usual for this business type' }) suggested: boolean;
  @ApiProperty() enabled: boolean;
}

class AddressView extends OmitType(SetupAddress, ['state', 'city'] as const) {
  @ApiProperty({ type: String, nullable: true }) state: string | null;
  @ApiProperty({ type: String, nullable: true }) city: string | null;
}

class BusinessDetailsView extends OmitType(BusinessDetailsDto, ['address'] as const) {
  @ApiProperty({ type: AddressView }) address: AddressView;
}

export class OnboardingView {
  @ApiProperty({ format: 'uuid' }) tenantId: string;
  @ApiProperty({ example: 'Siva Mart' }) tenantName: string;
  @ApiProperty({ example: 'grocery' }) businessType: string;
  @ApiProperty({ example: 1, description: 'The first step that is not done, 1 to 8' }) currentStep: number;
  @ApiProperty({ type: [Number], example: [] }) completedSteps: number[];
  @ApiProperty({ description: 'All 8 steps are saved or skipped' }) completed: boolean;
  @ApiProperty({ type: BusinessDetailsView }) businessDetails: BusinessDetailsView;
  @ApiProperty({ type: CurrencyTaxView }) currencyTax: CurrencyTaxView;
  @ApiProperty({ type: BranchDto }) branch: BranchDto;
  @ApiProperty({ type: [ModuleView] }) modules: ModuleView[];
  @ApiProperty({ type: CatalogDto }) catalog: CatalogDto;
  @ApiProperty({ type: OpeningStockDto }) openingStock: OpeningStockDto;
  @ApiProperty({ type: EmailSenderDto }) emailSender: EmailSenderDto;
  @ApiProperty({ type: StaffInvitesDto }) staffInvites: StaffInvitesDto;
}
