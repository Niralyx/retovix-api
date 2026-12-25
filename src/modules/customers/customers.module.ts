import { Module } from '@nestjs/common';
import { OrganizationAccessModule } from '../organization/access/organization-access.module';
import { CustomersController } from './customers.controller';
import { CustomersService } from './customers.service';

@Module({ imports: [OrganizationAccessModule], controllers: [CustomersController], providers: [CustomersService] })
export class CustomersModule {}
