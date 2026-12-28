import { Module } from '@nestjs/common';
import { OrganizationAccessModule } from '../organization/access/organization-access.module';
import { ExpenseCategoriesController, ExpensesController, IncomeCategoriesController, IncomeController } from './money-records.controllers';
import { MoneyCategoriesService } from './money-categories.service';
import { MoneyRecordsService } from './money-records.service';

/** Money that is spent or received for something other than a bill. */
@Module({ imports: [OrganizationAccessModule], controllers: [ExpensesController, ExpenseCategoriesController, IncomeController, IncomeCategoriesController], providers: [MoneyRecordsService, MoneyCategoriesService] })
export class MoneyRecordsModule {}
