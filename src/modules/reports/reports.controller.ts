import { Controller, Get, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { AppError } from '../../common/errors/app-error';
import { Endpoint } from '../../common/http/endpoint';
import { CurrentBusiness, type CurrentBusinessInfo } from '../organization/access/business.guard';
import type { Permission } from '../organization/access/permissions';
import { CashierReportService } from './cashier-report.service';
import { ProfitReportService } from './profit-report.service';
import { ItemReportQueryDto, ItemReportView, ReportOptionsView, ReportQueryDto, SalesReportView, TaxReportView } from './reports.dto';
import { ReportsService } from './reports.service';
import { CashierReportView, ProfitReportView, StockReportQueryDto, StockReportView } from './shop-reports.dto';
import { StockReportService } from './stock-report.service';

const see: Permission[] = ['report.view'];
/** Needed as well for what the goods cost. */
function needsCosts(current: CurrentBusinessInfo) {
  if (!current.can('cost.view')) throw new AppError('FORBIDDEN');
}

@ApiTags('16. Shop: reports')
@Controller('tenant/reports')
export class ReportsController {
  constructor(private readonly reports: ReportsService, private readonly profits: ProfitReportService, private readonly people: CashierReportService, private readonly stocks: StockReportService) {}

  @Get('profit')
  @Endpoint({ summary: 'Profit by day and by item', message: 'Report loaded.', data: ProfitReportView, business: see, plan: 'reports', errors: ['VALIDATION_FAILED'], description: 'Sales without tax, minus what the goods cost when they were sold. Then lost goods, expenses and other income. Needs `cost.view` too.' })
  profit(@CurrentBusiness() current: CurrentBusinessInfo, @Query() query: ReportQueryDto) {
    needsCosts(current);
    return this.profits.profit(current, query);
  }

  @Get('cashiers')
  @Endpoint({ summary: 'Sales by cashier, and cash at closings', message: 'Report loaded.', data: CashierReportView, business: see, plan: 'reports', errors: ['VALIDATION_FAILED'], description: 'A return counts for the person who paid it back.' })
  cashiers(@CurrentBusiness() current: CurrentBusinessInfo, @Query() query: ReportQueryDto) {
    return this.people.cashiers(current, query);
  }

  @Get('stock')
  @Endpoint({ summary: 'Value of the stock on one day', message: 'Report loaded.', data: StockReportView, business: see, plan: 'reports', errors: ['VALIDATION_FAILED'], description: 'At cost, by store, category and item. Needs `cost.view` too.' })
  stock(@CurrentBusiness() current: CurrentBusinessInfo, @Query() query: StockReportQueryDto) {
    needsCosts(current);
    return this.stocks.stock(current, query);
  }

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
