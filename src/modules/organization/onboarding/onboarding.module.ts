import { Module } from '@nestjs/common';
import { OrganizationAccessModule } from '../access/organization-access.module';
import { OrganizationAccountModule } from '../account/organization-account.module';
import { OnboardingController } from './onboarding.controller';
import { OnboardingService } from './onboarding.service';

@Module({
  imports: [OrganizationAccessModule, OrganizationAccountModule],
  controllers: [OnboardingController],
  providers: [OnboardingService],
})
export class OnboardingModule {}
