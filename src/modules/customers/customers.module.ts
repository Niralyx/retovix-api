import { Module } from '@nestjs/common';
import { OrganizationAccessModule } from '../organization/access/organization-access.module';
import { ImportsModule } from '../imports/imports.module';
import { CustomerImport } from './customer-import.service';
import { CustomersController } from './customers.controller';
import { CustomersService } from './customers.service';

@Module({ imports: [OrganizationAccessModule, ImportsModule], controllers: [CustomersController], providers: [CustomersService, CustomerImport] })
export class CustomersModule {}
