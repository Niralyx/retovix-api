import { Module } from '@nestjs/common';
import { OrganizationAccessModule } from './access/organization-access.module';
import { OrganizationAccountModule } from './account/organization-account.module';
import { OrganizationAuthModule } from './auth/organization-auth.module';
import { OrganizationBillingModule } from './billing/organization-billing.module';
import { OrganizationBusinessModule } from './business/organization-business.module';
import { OnboardingModule } from './onboarding/onboarding.module';
import { TaxesModule } from './taxes/taxes.module';

/** Everything for a new customer company: sign-up, sign-in, business setup and settings, plan, first shop setup, taxes. */
@Module({
  imports: [OrganizationAccessModule, OrganizationAuthModule, OrganizationAccountModule, OrganizationBusinessModule, OrganizationBillingModule, OnboardingModule, TaxesModule],
  // For the guards in app.module.ts.
  exports: [OrganizationAuthModule, OrganizationAccessModule],
})
export class OrganizationModule {}
