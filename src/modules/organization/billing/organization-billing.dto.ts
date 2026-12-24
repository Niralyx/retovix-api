import { ApiProperty } from '@nestjs/swagger';
import { IsIn } from 'class-validator';
import { BILLING_CYCLES, type BillingCycle, type Plan, PLAN_CODES } from './plans';

export class ChangePlanDto {
  @ApiProperty({ enum: PLAN_CODES, example: 'premium' })
  @IsIn(PLAN_CODES, { message: 'Select a plan' })
  plan: Plan;

  @ApiProperty({ enum: BILLING_CYCLES, example: 'yearly' })
  @IsIn(BILLING_CYCLES, { message: 'Select monthly or yearly' })
  billing: BillingCycle;
}

export class PlanView {
  @ApiProperty({ enum: PLAN_CODES }) code: Plan;
  @ApiProperty({ example: 'Professional' }) name: string;
  @ApiProperty({ example: 'INR' }) currency: string;
  @ApiProperty({ example: 159900, description: 'Per location and month when billed monthly, in paise, without tax' }) monthlyMinor: number;
  @ApiProperty({ example: 129900, description: 'Per location and month when billed yearly, in paise, without tax' }) yearlyMinor: number;
  @ApiProperty({ example: 15 }) trialDays: number;
}

export const SUBSCRIPTION_STATES = ['active', 'trialing', 'trial_ended'] as const;

export class SubscriptionView {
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
