import { Module } from '@nestjs/common';
import { OrganizationAccessModule } from '../access/organization-access.module';
import { OrganizationAccountModule } from '../account/organization-account.module';
import { OrganizationBillingModule } from '../billing/organization-billing.module';
import { BusinessProfileController } from './business-profile.controller';
import { BusinessProfileService } from './business-profile.service';
import { OrganizationProvisioningService } from './organization-provisioning.service';
import { OrganizationSetupController } from './organization-setup.controller';
import { OrganizationSetupService } from './organization-setup.service';

@Module({
  imports: [OrganizationAccessModule, OrganizationAccountModule, OrganizationBillingModule],
  controllers: [OrganizationSetupController, BusinessProfileController],
  providers: [OrganizationSetupService, OrganizationProvisioningService, BusinessProfileService],
})
export class OrganizationBusinessModule {}
