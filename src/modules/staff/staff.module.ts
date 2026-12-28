import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { OrganizationAccessModule } from '../organization/access/organization-access.module';
import { OrganizationAccountModule } from '../organization/account/organization-account.module';
import { OrganizationAuthModule } from '../organization/auth/organization-auth.module';
import { OrganizationBillingModule } from '../organization/billing/organization-billing.module';
import { InvitationsController } from './invitations.controller';
import { InvitationsService } from './invitations.service';
import { StaffController } from './staff.controller';
import { Invitation, InvitationSchema } from './staff.schemas';
import { StaffService } from './staff.service';

/** Who works in a shop: invitations, roles and stores. */
@Module({
  imports: [OrganizationAccessModule, OrganizationAccountModule, OrganizationAuthModule, OrganizationBillingModule, MongooseModule.forFeature([{ name: Invitation.name, schema: InvitationSchema }])],
  controllers: [StaffController, InvitationsController],
  providers: [StaffService, InvitationsService],
})
export class StaffModule {}
