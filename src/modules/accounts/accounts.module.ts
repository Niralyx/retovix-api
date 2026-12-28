import { Module } from '@nestjs/common';
import { OrganizationAccessModule } from '../organization/access/organization-access.module';
import { AccountReportsController } from './account-reports.controller';
import { AccountReportsService } from './account-reports.service';
import { BalanceReportsService } from './balance-reports.service';
import { AccountsController } from './accounts.controller';
import { AccountsService } from './accounts.service';

/** Where the money of a business is. */
@Module({ imports: [OrganizationAccessModule], controllers: [AccountsController, AccountReportsController], providers: [AccountsService, AccountReportsService, BalanceReportsService] })
export class AccountsModule {}
