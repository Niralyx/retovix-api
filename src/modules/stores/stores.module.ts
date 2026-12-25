import { Module } from '@nestjs/common';
import { OrganizationAccessModule } from '../organization/access/organization-access.module';
import { OrganizationBillingModule } from '../organization/billing/organization-billing.module';
import { StoresController } from './stores.controller';
import { StoresService } from './stores.service';

/** The places where a business sells and keeps stock. */
@Module({ imports: [OrganizationAccessModule, OrganizationBillingModule], controllers: [StoresController], providers: [StoresService] })
export class StoresModule {}
