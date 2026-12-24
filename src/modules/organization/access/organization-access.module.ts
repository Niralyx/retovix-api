import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { OrganizationAccessService } from './organization-access.service';
import { Membership, MembershipSchema, Tenant, TenantSchema } from './organization.schemas';

@Module({
  imports: [MongooseModule.forFeature([{ name: Tenant.name, schema: TenantSchema }, { name: Membership.name, schema: MembershipSchema }])],
  providers: [OrganizationAccessService],
  exports: [MongooseModule, OrganizationAccessService],
})
export class OrganizationAccessModule {}
