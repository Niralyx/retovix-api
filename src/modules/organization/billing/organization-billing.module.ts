import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { Invitation, InvitationSchema } from '../../staff/staff.schemas';
import { OrganizationAccessModule } from '../access/organization-access.module';
import { User, UserSchema } from '../account/organization-user.schema';
import { OrganizationBillingController } from './organization-billing.controller';
import { OrganizationBillingService } from './organization-billing.service';
import { Subscription, SubscriptionSchema } from './organization-subscription.schema';
import { TrialNoticesService } from './trial-notices.service';

@Module({
  imports: [OrganizationAccessModule, MongooseModule.forFeature([{ name: Subscription.name, schema: SubscriptionSchema }, { name: Invitation.name, schema: InvitationSchema }, { name: User.name, schema: UserSchema }])],
  controllers: [OrganizationBillingController],
  providers: [OrganizationBillingService, TrialNoticesService],
  exports: [OrganizationBillingService],
})
export class OrganizationBillingModule {}
