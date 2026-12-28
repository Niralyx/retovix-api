import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { PERMISSIONS } from '../access/permissions';
import {
  IsIn, IsInt, IsISO31661Alpha2, IsISO4217CurrencyCode, IsNotEmpty, IsOptional, IsPhoneNumber, IsString, IsTimeZone, Matches, Max, MaxLength, Min, Validate,
  type ValidationArguments, ValidatorConstraint, type ValidatorConstraintInterface,
} from 'class-validator';
import { EmptyToUndefined, Trim, UpperCase } from '../../../common/http/validation';
import { BILLING_CYCLES, type BillingCycle, type Plan, PLAN_CODES } from '../billing/plans';
import { SubscriptionView } from '../billing/organization-billing.dto';
import { findBusinessType, LANGUAGES, type Vertical, VERTICALS } from './business-types';
import { TENANT_STATUSES, type TenantStatus } from '../access/organization.schemas';

export const GSTIN = /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;

@ValidatorConstraint({ name: 'businessType' })
class BelongsToVertical implements ValidatorConstraintInterface {
  validate(value: unknown, { object }: ValidationArguments) {
    return typeof value === 'string' && Boolean(findBusinessType((object as BusinessSetupDto).vertical, value));
  }
  defaultMessage() {
    return 'Select your business type';
  }
}

@ValidatorConstraint({ name: 'calendarDate' })
export class IsCalendarDate implements ValidatorConstraintInterface {
  validate(value: unknown) {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const date = new Date(`${value}T00:00:00Z`);
    return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value);
  }
  defaultMessage() {
    return 'Select an inventory start date';
  }
}

/** Field names are the ones of the business setup form, so errors appear below the right field. */
export class BusinessSetupDto {
  @ApiProperty({ enum: VERTICALS, example: 'retail' })
  @IsIn(VERTICALS, { message: 'Select Retail or Restaurant' })
  vertical: Vertical;

  @ApiProperty({ example: 'Siva Mart', maxLength: 100 })
  @Trim() @IsString() @MaxLength(100) @IsNotEmpty({ message: 'Enter your business name' })
  businessName: string;

  @ApiProperty({ example: '+919840112233', description: 'With country code' })
  @Trim() @IsPhoneNumber(undefined, { message: 'Enter a valid business phone number' })
  phone: string;

  @ApiProperty({ example: 'grocery', description: 'A code from GET /organization/business-types for this vertical' })
  @Validate(BelongsToVertical)
  businessType: string;

  @ApiProperty({ example: 'IN', description: 'ISO 3166 code' })
  @UpperCase() @IsISO31661Alpha2({ message: 'Select country' })
  country: string;

  @ApiProperty({ example: 'Tamil Nadu', maxLength: 80 })
  @Trim() @IsString() @MaxLength(80) @IsNotEmpty({ message: 'Select a State/Union Territory' })
  state: string;

  @ApiPropertyOptional({ example: '33AABCS1429B1ZS', description: 'Only the format is checked, not whether it is registered.' })
  @EmptyToUndefined() @UpperCase() @IsOptional()
  @Matches(GSTIN, { message: 'Enter a valid 15 digit GSTIN number' })
  gstin?: string;

  @ApiPropertyOptional({ example: '42 Anna Salai' }) @Trim() @IsOptional() @IsString() @MaxLength(200)
  street?: string;

  @ApiPropertyOptional({ example: 'Chennai' }) @Trim() @IsOptional() @IsString() @MaxLength(80)
  city?: string;

  @ApiPropertyOptional({ example: '600002' }) @Trim() @IsOptional() @IsString() @MaxLength(20)
  postalCode?: string;

  @ApiProperty({ example: 'Asia/Kolkata' })
  @IsTimeZone({ message: 'Select a time zone' })
  timezone: string;

  @ApiPropertyOptional({ enum: LANGUAGES, default: 'en' })
  @IsOptional() @IsIn(LANGUAGES, { message: 'Select a language' })
  language?: string;

  @ApiPropertyOptional({ example: 4, minimum: 1, maximum: 12, description: 'First month of the fiscal year. Default: April in India, else January' })
  @IsOptional() @IsInt({ message: 'Select a fiscal year' }) @Min(1, { message: 'Select a fiscal year' }) @Max(12, { message: 'Select a fiscal year' })
  fiscalYearStartMonth?: number;

  @ApiProperty({ example: 'INR', description: 'ISO 4217 code' })
  @IsISO4217CurrencyCode({ message: 'Select a currency' })
  currency: string;

  @ApiProperty({ example: '2026-04-01', format: 'date' })
  @Validate(IsCalendarDate)
  inventoryStartDate: string;

  @ApiPropertyOptional({ enum: PLAN_CODES, description: 'Default: the plan chosen at sign-up' })
  @IsOptional() @IsIn(PLAN_CODES, { message: 'Select a plan' })
  plan?: Plan;

  @ApiPropertyOptional({ enum: BILLING_CYCLES, description: 'Default: chosen at sign-up' })
  @IsOptional() @IsIn(BILLING_CYCLES, { message: 'Select monthly or yearly' })
  billing?: BillingCycle;
}

export class BusinessTypeView {
  @ApiProperty({ example: 'grocery' }) code: string;
  @ApiProperty({ example: 'Grocery & Departmental Store' }) label: string;
  @ApiProperty({ type: [String], example: ['batch_expiry'], description: 'Modules the first branch starts with' }) modules: string[];
}

export class VerticalView {
  @ApiProperty({ enum: VERTICALS }) vertical: Vertical;
  @ApiProperty({ type: [BusinessTypeView] }) types: BusinessTypeView[];
}

export class SetupStepView {
  @ApiProperty({ example: 'database' }) code: string;
  @ApiProperty({ example: 'Provisioning isolated tenant database & collections' }) label: string;
  @ApiProperty({ enum: ['waiting', 'running', 'done', 'failed'] }) state: 'waiting' | 'running' | 'done' | 'failed';
}

export class ProvisioningView {
  @ApiProperty({ format: 'uuid' }) tenantId: string;
  @ApiProperty({ enum: TENANT_STATUSES }) status: TenantStatus;
  @ApiProperty({ type: [SetupStepView] }) steps: SetupStepView[];
  @ApiProperty({ type: String, nullable: true, description: 'Set when the status is active' }) dashboardUrl: string | null;
}

class ReceiptView {
  @ApiProperty({ enum: [58, 80], description: 'Width of the paper in millimetres' }) paper: number;
  @ApiProperty({ example: 'Thank you. Please visit again.', description: 'Below the bill. Empty: nothing' }) lastLine: string;
}

export class MyOrganizationView {
  @ApiProperty({ format: 'uuid', description: 'Membership id' }) id: string;
  @ApiProperty({ format: 'uuid' }) tenantId: string;
  @ApiProperty({ example: '60148273915' }) orgId: string;
  @ApiProperty({ example: 'siva-mart' }) slug: string;
  @ApiProperty({ example: 'Siva Mart' }) name: string;
  @ApiProperty({ enum: VERTICALS }) vertical: Vertical;
  @ApiProperty({ example: 'grocery' }) businessType: string;
  @ApiProperty({ example: 'Grocery & Departmental Store' }) businessTypeLabel: string;
  @ApiProperty({ enum: TENANT_STATUSES }) status: TenantStatus;
  @ApiProperty({ example: 'Owner' }) role: string;
  @ApiProperty({ enum: Object.keys(PERMISSIONS), isArray: true, description: 'What you may do there' }) permissions: string[];
  @ApiProperty({ description: 'You may use every store' }) allBranches: boolean;
  @ApiProperty() isDefault: boolean;
  @ApiProperty({ example: 'IN' }) country: string;
  @ApiProperty({ example: 'Tamil Nadu' }) state: string;
  @ApiProperty({ example: 'INR' }) currency: string;
  @ApiProperty({ type: ReceiptView }) receipt: ReceiptView;
  @ApiProperty({ type: SubscriptionView }) subscription: SubscriptionView;
  @ApiProperty({ example: 1 }) branchesCount: number;
  @ApiProperty() onboardingCompleted: boolean;
  @ApiProperty({ example: 1 }) onboardingStep: number;
  @ApiProperty() createdAt: Date;
  @ApiProperty({ type: String, nullable: true }) dashboardUrl: string | null;
}

export class MyOrganizationsView {
  @ApiProperty({ type: [MyOrganizationView] }) tenants: MyOrganizationView[];
  @ApiProperty({ type: [Object], description: 'Always empty: an invitation is opened with its emailed link' }) pendingInvitations: object[];
}
