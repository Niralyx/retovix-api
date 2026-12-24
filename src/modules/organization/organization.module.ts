import { Module } from '@nestjs/common';
import { OrganizationAccountModule } from './account/organization-account.module';
import { OrganizationAuthModule } from './auth/organization-auth.module';
import { OrganizationBillingModule } from './billing/organization-billing.module';
import { OrganizationBusinessModule } from './business/organization-business.module';

/** Everything for a new customer company: sign-up, sign-in, business setup and settings, plan. */
@Module({
  imports: [OrganizationAuthModule, OrganizationAccountModule, OrganizationBusinessModule, OrganizationBillingModule],
  exports: [OrganizationAuthModule],
})
export class OrganizationModule {}
