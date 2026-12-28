import { Module } from '@nestjs/common';
import { OrganizationAccessModule } from '../organization/access/organization-access.module';
import { AccountsController } from './accounts.controller';
import { AccountsService } from './accounts.service';

/** Where the money of a business is. */
@Module({ imports: [OrganizationAccessModule], controllers: [AccountsController], providers: [AccountsService] })
export class AccountsModule {}
