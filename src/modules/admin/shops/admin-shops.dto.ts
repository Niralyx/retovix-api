import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsISO8601, IsNotEmpty, IsOptional, IsString, Matches, Max, MaxLength, Min, ValidateIf } from 'class-validator';
import { Trim } from '../../../common/http/validation';
import { TENANT_STATUSES, type TenantStatus } from '../../organization/access/organization.schemas';
import { ChangePlanDto, PlanRequestView, SubscriptionView } from '../../organization/billing/organization-billing.dto';

export class ShopsQueryDto {
  @ApiPropertyOptional({ description: 'Part of the name, address or number of the shop, or of the owner\'s email' }) @IsOptional() @Trim() @IsString() @MaxLength(100) search = '';
  @ApiPropertyOptional({ enum: TENANT_STATUSES }) @IsOptional() @IsIn(TENANT_STATUSES) status?: TenantStatus;
  @ApiPropertyOptional({ enum: ['true'], description: 'Only shops that asked for a plan and wait for an answer' }) @IsOptional() @IsIn(['true']) asked?: 'true';
  @ApiPropertyOptional({ default: 1 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100_000) page = 1;
}
export class ReasonDto {
  @ApiProperty({ example: 'Not paid since November', description: 'The owner gets it by email when the shop is suspended' }) @Trim() @IsString() @MaxLength(300) @IsNotEmpty({ message: 'Write down the reason' }) reason: string;
}
export class ShopPlanDto extends ChangePlanDto {
  @ApiProperty({ enum: ['trialing', 'active'], description: '`active`: paid. Free is always active' }) @IsIn(['trialing', 'active'], { message: 'Select trial or paid' }) status: 'trialing' | 'active';
  @ApiProperty({ type: String, nullable: true, example: '2027-01-31', description: 'Last day of the trial, in the timezone of the shop. Only for `trialing`' })
  @ValidateIf(({ status, plan }: ShopPlanDto) => status === 'trialing' && plan !== 'free') @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'Choose a date' }) @IsISO8601({ strict: true }, { message: 'Choose a date' })
  trialEndsOn: string | null;
  @ApiProperty({ example: 'Asked for more time by phone' }) @Trim() @IsString() @MaxLength(300) @IsNotEmpty({ message: 'Write down the reason' }) reason: string;
}

class ShopOwnerView {
  @ApiProperty() name: string;
  @ApiProperty() email: string;
  @ApiProperty() phone: string;
}
export class ShopRowView {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty({ example: '60112345678' }) number: string;
  @ApiProperty() name: string;
  @ApiProperty({ example: 'Bakery & Sweet Shop' }) businessType: string;
  @ApiProperty({ enum: TENANT_STATUSES }) status: TenantStatus;
  @ApiProperty() createdAt: string;
  @ApiProperty({ type: ShopOwnerView }) owner: ShopOwnerView;
  @ApiProperty({ type: SubscriptionView, nullable: true }) subscription: SubscriptionView | null;
  @ApiProperty({ type: PlanRequestView, nullable: true, description: 'Goes away when a paid plan or Free is set' }) planRequest: PlanRequestView | null;
  @ApiProperty({ type: String, nullable: true, description: 'Null: no bill yet, or `reachable` is false' }) lastSaleAt: string | null;
  @ApiProperty({ description: 'False: its database did not answer, so the last sale is not known' }) reachable: boolean;
}
export class ShopPageView {
  @ApiProperty({ type: [ShopRowView] }) items: ShopRowView[];
  @ApiProperty() total: number;
  @ApiProperty() page: number;
  @ApiProperty() pageSize: number;
}
class ShopStoreView {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty() name: string;
  @ApiProperty() city: string;
  @ApiProperty() active: boolean;
}
class SuspensionView {
  @ApiProperty() at: string;
  @ApiProperty() by: string;
  @ApiProperty() reason: string;
}
export class ShopView extends ShopRowView {
  @ApiProperty({ example: 'siva-mart' }) slug: string;
  @ApiProperty() phone: string;
  @ApiProperty({ type: [String] }) address: string[];
  @ApiProperty() gstin: string;
  @ApiProperty({ example: 'INR' }) currency: string;
  @ApiProperty({ example: 'Asia/Kolkata' }) timezone: string;
  @ApiProperty({ example: '2026-12-25', description: 'In that timezone' }) today: string;
  @ApiProperty({ type: [ShopStoreView] }) stores: ShopStoreView[];
  @ApiProperty({ description: 'People who can sign in, with the owner' }) people: number;
  @ApiProperty({ type: SuspensionView, nullable: true }) suspension: SuspensionView | null;
}
