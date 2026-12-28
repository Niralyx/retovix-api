import { Module } from '@nestjs/common';
import { OrganizationAccessModule } from '../organization/access/organization-access.module';
import { CashierReportService } from './cashier-report.service';
import { ProfitReportService } from './profit-report.service';
import { ReportsController } from './reports.controller';
import { ReportsService } from './reports.service';
import { StockReportService } from './stock-report.service';

@Module({ imports: [OrganizationAccessModule], controllers: [ReportsController], providers: [ReportsService, ProfitReportService, CashierReportService, StockReportService], exports: [ReportsService] })
export class ReportsModule {}
