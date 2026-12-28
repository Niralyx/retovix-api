import { Controller, Get, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Endpoint } from '../../common/http/endpoint';
import { CurrentBusiness, type CurrentBusinessInfo } from '../organization/access/business.guard';
import type { Permission } from '../organization/access/permissions';
import { ItemReportQueryDto, ItemReportView, ReportOptionsView, ReportQueryDto, SalesReportView, TaxReportView } from './reports.dto';
import { ReportsService } from './reports.service';

const see: Permission[] = ['report.view'];

@ApiTags('16. Shop: reports')
@Controller('tenant/reports')
export class ReportsController {
  constructor(private readonly reports: ReportsService) {}

  @Get('options')
  @Endpoint({ summary: 'What reports can be filtered by', message: 'Options loaded.', data: ReportOptionsView, business: see, plan: 'reports' })
  options(@CurrentBusiness() current: CurrentBusinessInfo) {
    return this.reports.options(current);
  }

  @Get('sales')
  @Endpoint({ summary: 'Sales by day and by payment method', message: 'Report loaded.', data: SalesReportView, business: see, plan: 'reports', errors: ['VALIDATION_FAILED'], description: 'Cancelled bills do not count. A return counts on the day the goods came back.' })
  sales(@CurrentBusiness() current: CurrentBusinessInfo, @Query() query: ReportQueryDto) {
    return this.reports.sales(current, query);
  }

  @Get('items')
  @Endpoint({ summary: 'Best-selling items', message: 'Report loaded.', data: ItemReportView, business: see, plan: 'reports', errors: ['VALIDATION_FAILED'] })
  items(@CurrentBusiness() current: CurrentBusinessInfo, @Query() query: ItemReportQueryDto) {
    return this.reports.items(current, query);
  }

  @Get('tax')
  @Endpoint({ summary: 'Tax by rate and by HSN code', message: 'Report loaded.', data: TaxReportView, business: see, plan: 'reports', errors: ['VALIDATION_FAILED'] })
  tax(@CurrentBusiness() current: CurrentBusinessInfo, @Query() query: ReportQueryDto) {
    return this.reports.tax(current, query);
  }
}
