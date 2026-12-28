import { Module } from '@nestjs/common';
import { OrganizationAccessModule } from '../organization/access/organization-access.module';
import { ExpenseCategoriesController, ExpensesController } from './expenses.controller';
import { MoneyCategoriesService } from './money-categories.service';
import { MoneyRecordsService } from './money-records.service';

/** Money that is spent on something other than a bill. */
@Module({ imports: [OrganizationAccessModule], controllers: [ExpensesController, ExpenseCategoriesController], providers: [MoneyRecordsService, MoneyCategoriesService] })
export class MoneyRecordsModule {}
