import { ApiProperty } from '@nestjs/swagger';
import { IsIn } from 'class-validator';
import { BILLING_CYCLES, type BillingCycle, type Plan, PLAN_CODES, PLAN_FEATURES, type PlanFeature, type PlanLimits } from './plans';

export class ChangePlanDto {
  @ApiProperty({ enum: PLAN_CODES, example: 'premium' })
  @IsIn(PLAN_CODES, { message: 'Select a plan' })
  plan: Plan;

  @ApiProperty({ enum: BILLING_CYCLES, example: 'yearly' })
  @IsIn(BILLING_CYCLES, { message: 'Select monthly or yearly' })
  billing: BillingCycle;
}

class PlanLimitsView implements PlanLimits {
  @ApiProperty({ type: Number, nullable: true, example: 5, description: 'Most open stores. Null: no limit' }) maxStores: number | null;
  @ApiProperty({ type: Number, nullable: true, example: 25, description: 'Most people, with the owner and open invitations. Null: no limit' }) maxPeople: number | null;
  @ApiProperty({ enum: PLAN_FEATURES, isArray: true, description: 'Parts of the app that not every plan has. Reports and imports are missing once the trial has ended' }) features: PlanFeature[];
}

export class PlanView extends PlanLimitsView {
  @ApiProperty({ enum: PLAN_CODES }) code: Plan;
  @ApiProperty({ example: 'Professional' }) name: string;
  @ApiProperty({ example: 'INR' }) currency: string;
  @ApiProperty({ example: 159900, description: 'Per location and month when billed monthly, in paise, without tax' }) monthlyMinor: number;
  @ApiProperty({ example: 129900, description: 'Per location and month when billed yearly, in paise, without tax' }) yearlyMinor: number;
  @ApiProperty({ example: 15 }) trialDays: number;
}

export const SUBSCRIPTION_STATES = ['active', 'trialing', 'trial_ended'] as const;

export class SubscriptionView extends PlanLimitsView {
  @ApiProperty({ format: 'uuid' }) tenantId: string;
  @ApiProperty({ enum: PLAN_CODES }) plan: Plan;
  @ApiProperty({ example: 'Professional' }) planName: string;
  @ApiProperty({ enum: BILLING_CYCLES }) billing: BillingCycle;
  @ApiProperty({ enum: SUBSCRIPTION_STATES }) status: (typeof SUBSCRIPTION_STATES)[number];
  @ApiProperty({ type: Date, nullable: true }) trialEndsAt: Date | null;
  @ApiProperty({ example: 15 }) trialDaysLeft: number;
  @ApiProperty({ example: 1 }) locations: number;
  @ApiProperty({ example: 'INR' }) currency: string;
  @ApiProperty({ example: 129900, description: 'Per location and month, in paise, without tax' }) perMonthMinor: number;
  @ApiProperty({ example: 1558800, description: 'For all locations and the whole month or year, in paise, without tax' }) perPeriodMinor: number;
}
